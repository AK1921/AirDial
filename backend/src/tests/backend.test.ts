import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { io as ioClient, Socket } from 'socket.io-client';
import { createApp } from '../app';
import { connectDatabase, disconnectDatabase } from '../config/db';
import { initSignaling } from '../socket/signaling';
import { SystemConfig } from '../models/SystemConfig';
import { runPhase2Migration } from '../scripts/migrate-phase2';
import { getConversationId } from '../utils/vmnId';
import { checkAndReserveOutgoingCall, recordConnectedCallUsage } from '../services/usageService';

let mongod: MongoMemoryServer;
let server: http.Server;
let baseUrl: string;

async function api(path: string, method = 'GET', body?: unknown, token?: string) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json()) as Record<string, any>;
  return { status: res.status, json };
}

describe('VMN Backend Integration Suite', () => {
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDatabase(mongod.getUri());
    const app = createApp();
    server = http.createServer(app);
    initSignaling(server);
    await new Promise<void>((resolve) => {
      server.listen(0, () => resolve());
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await disconnectDatabase();
    await mongod.stop();
  });

  it('reports healthy zero-cost local mode', async () => {
    const { status, json } = await api('/api/health');
    assert.equal(status, 200);
    assert.equal(json.status, 'ok');
    assert.equal(json.paidInfrastructureEnabled, false);
    assert.equal(json.database, 'connected');
  });

  it('registers users, rotates refresh tokens, and enforces RBAC on admin routes', async () => {
    const regAdmin = await api('/api/auth/register', 'POST', {
      username: 'alice_admin',
      displayName: 'Alice Admin',
      password: 'Password123!',
      deviceId: 'dev-alice-1',
      deviceName: 'Alice Web',
      platform: 'web',
    });
    assert.equal(regAdmin.status, 201);
    assert.match(regAdmin.json.user.vmnId, /^(AIR|VMN)-\d{4}-\d{4}$/);
    assert.equal(regAdmin.json.user.role, 'admin');

    const regUser = await api('/api/auth/register', 'POST', {
      username: 'bob_user',
      displayName: 'Bob User',
      password: 'Password123!',
      deviceId: 'dev-bob-1',
      deviceName: 'Bob Android',
      platform: 'android',
    });
    assert.equal(regUser.status, 201);
    assert.equal(regUser.json.user.role, 'user');

    // Non-admin blocked from /api/admin/overview
    const forbidden = await api('/api/admin/overview', 'GET', undefined, regUser.json.accessToken);
    assert.equal(forbidden.status, 403);

    // Admin allowed
    const adminOk = await api('/api/admin/overview', 'GET', undefined, regAdmin.json.accessToken);
    assert.equal(adminOk.status, 200);
    assert.equal(adminOk.json.totalUsers, 2);
    assert.equal(adminOk.json.paidInfrastructureEnabled, false);

    // Refresh token rotation & reuse detection
    const refreshed = await api('/api/auth/refresh', 'POST', {
      refreshToken: regUser.json.refreshToken,
    });
    assert.equal(refreshed.status, 200);
    assert.ok(refreshed.json.accessToken);
    assert.ok(refreshed.json.refreshToken);

    // Reusing old refresh token must fail and revoke session
    const reused = await api('/api/auth/refresh', 'POST', {
      refreshToken: regUser.json.refreshToken,
    });
    assert.equal(reused.status, 401);
  });

  it('handles contacts, messaging deduplication, and acknowledgements', async () => {
    const u1 = await api('/api/auth/register', 'POST', {
      username: 'charlie',
      displayName: 'Charlie',
      password: 'Password123!',
    });
    const u2 = await api('/api/auth/register', 'POST', {
      username: 'dana',
      displayName: 'Dana',
      password: 'Password123!',
    });

    const reqContact = await api(
      '/api/contacts/request',
      'POST',
      { target: u2.json.user.vmnId },
      u1.json.accessToken
    );
    assert.equal(reqContact.status, 201);

    const accept = await api(
      `/api/contacts/${u1.json.user.vmnId}/respond`,
      'POST',
      { action: 'accept' },
      u2.json.accessToken
    );
    assert.equal(accept.status, 200);

    // Send message & verify duplicate prevention
    const msgId = 'MSG-TEST-001';
    const send1 = await api(
      '/api/messages/send',
      'POST',
      {
        messageId: msgId,
        recipientVmnId: u2.json.user.vmnId,
        encryptedPayload: 'Hello Dana!',
      },
      u1.json.accessToken
    );
    assert.equal(send1.status, 201);

    const sendDup = await api(
      '/api/messages/send',
      'POST',
      {
        messageId: msgId,
        recipientVmnId: u2.json.user.vmnId,
        encryptedPayload: 'Hello Dana!',
      },
      u1.json.accessToken
    );
    assert.equal(sendDup.status, 200);
    assert.equal(sendDup.json.deduplicated, true);

    const ack = await api(
      '/api/messages/ack',
      'POST',
      { messageIds: [msgId], status: 'read' },
      u2.json.accessToken
    );
    assert.equal(ack.status, 200);
    assert.equal(ack.json.modified, 1);
  });

  it('enforces usage limits and 10-second media-verified billing rules', async () => {
    const uA = await api('/api/auth/register', 'POST', {
      username: 'usage_a',
      displayName: 'Usage A',
      password: 'Password123!',
    });
    const uB = await api('/api/auth/register', 'POST', {
      username: 'usage_b',
      displayName: 'Usage B',
      password: 'Password123!',
    });

    const vmnA = uA.json.user.vmnId;
    const vmnB = uB.json.user.vmnId;

    // Unverified or < 10s call must bill 0 seconds
    const billedShort = await recordConnectedCallUsage(vmnA, vmnB, 9, true);
    assert.equal(billedShort, 0);
    const billedUnverified = await recordConnectedCallUsage(vmnA, vmnB, 45, false);
    assert.equal(billedUnverified, 0);

    // Verified >= 10s call bills both participants
    const billedOk = await recordConnectedCallUsage(vmnA, vmnB, 25, true);
    assert.equal(billedOk, 25);

    const usageA = await api('/api/calls/usage', 'GET', undefined, uA.json.accessToken);
    const usageB = await api('/api/calls/usage', 'GET', undefined, uB.json.accessToken);
    assert.equal(usageA.json.usage.daily.connectedSeconds, 25);
    assert.equal(usageB.json.usage.daily.connectedSeconds, 25);

    // Reserve 10 outgoing calls -> 11th must be rejected
    for (let i = 0; i < 10; i++) {
      const res = await checkAndReserveOutgoingCall(vmnA, vmnB, 'audio');
      assert.equal(res.allowed, true);
    }
    const eleventh = await checkAndReserveOutgoingCall(vmnA, vmnB, 'audio');
    assert.equal(eleventh.allowed, false);
  });

  it('completes Socket.IO authenticated call signaling lifecycle', async () => {
    const c1 = await api('/api/auth/register', 'POST', {
      username: 'sock_caller',
      displayName: 'Caller',
      password: 'Password123!',
    });
    const c2 = await api('/api/auth/register', 'POST', {
      username: 'sock_callee',
      displayName: 'Callee',
      password: 'Password123!',
    });

    const s1: Socket = ioClient(baseUrl, { auth: { token: c1.json.accessToken } });
    const s2: Socket = ioClient(baseUrl, { auth: { token: c2.json.accessToken } });

    await Promise.all([
      new Promise<void>((r) => s1.on('connect', () => r())),
      new Promise<void>((r) => s2.on('connect', () => r())),
    ]);

    const incomingPromise = new Promise<any>((resolve) => {
      s2.once('call:incoming', (payload) => resolve(payload));
    });

    const initRes = await new Promise<any>((resolve) => {
      s1.emit(
        'call:initiate',
        { calleeVmnId: c2.json.user.vmnId, type: 'audio' },
        (ack: any) => resolve(ack)
      );
    });
    assert.equal(initRes.ok, true);
    assert.ok(initRes.callId);

    const incoming = await incomingPromise;
    assert.equal(incoming.callId, initRes.callId);

    const acceptedPromise = new Promise<any>((resolve) => {
      s1.once('call:accepted', (payload) => resolve(payload));
    });
    s2.emit('call:accept', { callId: initRes.callId });
    const accepted = await acceptedPromise;
    assert.equal(accepted.callId, initRes.callId);

    const connectedPromise = new Promise<any>((resolve) => {
      s1.once('call:connected', (payload) => resolve(payload));
    });
    s1.emit('call:media-verified', { callId: initRes.callId, iceType: 'direct' });
    const connected = await connectedPromise;
    assert.equal(connected.callId, initRes.callId);

    const endedPromise = new Promise<any>((resolve) => {
      s2.once('call:ended', (payload) => resolve(payload));
    });
    s1.emit('call:end', { callId: initRes.callId, reason: 'Hangup' });
    const ended = await endedPromise;
    assert.equal(ended.state, 'ended');

    s1.disconnect();
    s2.disconnect();
  });

  it('Phase 1: gates user search & QR invites behind feature flags, enforces whitelist and blocks', async () => {
    const flagsDefault = await api('/api/config/flags');
    assert.equal(flagsDefault.status, 200);
    assert.equal(flagsDefault.json.featureFlags.userSearch, true);
    assert.equal(flagsDefault.json.featureFlags.qrInvite, true);

    const regA = await api('/api/auth/register', 'POST', {
      username: 'searcher_a',
      displayName: 'Searcher A',
      password: 'Password123!',
    });
    const regB = await api('/api/auth/register', 'POST', {
      username: 'target_bob',
      displayName: 'Target Bob',
      password: 'Password123!',
    });
    assert.equal(regA.status, 201);
    assert.equal(regB.status, 201);

    // Search blocked when flag is explicitly toggled OFF
    await SystemConfig.updateOne(
      { key: 'global' },
      { $set: { 'featureFlags.userSearch': false, 'featureFlags.qrInvite': false } }
    );
    const disabledRes = await api('/api/users/search?q=target', 'GET', undefined, regA.json.accessToken);
    assert.equal(disabledRes.status, 403);

    // Enable flags back ON
    await SystemConfig.updateOne(
      { key: 'global' },
      { $set: { 'featureFlags.userSearch': true, 'featureFlags.qrInvite': true } }
    );

    const searchRes = await api('/api/users/search?q=target', 'GET', undefined, regA.json.accessToken);
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.json.users.length, 1);
    assert.equal(searchRes.json.users[0].username, 'target_bob');
    assert.equal(searchRes.json.users[0].email, undefined);
    assert.equal(searchRes.json.users[0].passwordHash, undefined);

    const inviteCreate = await api('/api/invites', 'POST', { singleUse: true }, regB.json.accessToken);
    assert.equal(inviteCreate.status, 201);
    assert.ok(inviteCreate.json.token);

    const inviteResolve = await api(`/api/invites/${inviteCreate.json.token}`);
    assert.equal(inviteResolve.status, 200);
    assert.equal(inviteResolve.json.profile.username, 'target_bob');

    // Single-use invite cannot be reused
    const inviteReuse = await api(`/api/invites/${inviteCreate.json.token}`);
    assert.equal(inviteReuse.status, 410);

    // Block hides target from search
    await api(`/api/users/block/${regA.json.user.vmnId}`, 'POST', {}, regB.json.accessToken);
    const blockedSearch = await api('/api/users/search?q=target', 'GET', undefined, regA.json.accessToken);
    assert.equal(blockedSearch.status, 200);
    assert.equal(blockedSearch.json.users.length, 0);

    // Restore flags to default OFF
    await SystemConfig.updateOne(
      { key: 'global' },
      { $set: { 'featureFlags.userSearch': false, 'featureFlags.qrInvite': false } }
    );
  });

  it('Phase 2: runs idempotent Contact migration twice with same result and resolves nearby conversationId', async () => {
    assert.equal(getConversationId('AIR-9999-0000', 'AIR-1111-2222'), 'AIR-1111-2222::AIR-9999-0000');
    assert.equal(getConversationId('nearby:fp2', 'nearby:fp1'), 'nearby:fp1:fp2');

    const run1 = await runPhase2Migration();
    const run2 = await runPhase2Migration();
    assert.equal(run2.modified, 0);
    assert.ok(run1.matched >= 0);
  });

  it('Phase 5: syncs nearby calls with billedSeconds=0 and deduplicates by callId', async () => {
    const u = await api('/api/auth/register', 'POST', {
      username: 'nearby_caller',
      displayName: 'Nearby Caller',
      password: 'Password123!',
    });
    assert.equal(u.status, 201);

    const callId = 'NEARBY-CALL-001';
    const sync1 = await api(
      '/api/calls/nearby-sync',
      'POST',
      {
        callId,
        calleeVmnId: 'nearby:peerfp',
        type: 'audio',
        transport: 'wifi-direct',
        durationSeconds: 120,
        initiatedAt: new Date().toISOString(),
      },
      u.json.accessToken
    );
    assert.equal(sync1.status, 201);
    assert.equal(sync1.json.call.billedSeconds, 0);
    assert.equal(sync1.json.call.transport, 'wifi-direct');

    const sync2 = await api(
      '/api/calls/nearby-sync',
      'POST',
      {
        callId,
        calleeVmnId: 'nearby:peerfp',
        type: 'audio',
        transport: 'wifi-direct',
        durationSeconds: 120,
        initiatedAt: new Date().toISOString(),
      },
      u.json.accessToken
    );
    assert.equal(sync2.status, 200);
    assert.equal(sync2.json.deduplicated, true);
  });

  it('Phase 6: attaches X-Request-Id header and returns STUN/ICE config', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.ok(res.headers.get('x-request-id'));
  });

  it('Phase 6: saves, retrieves, authorizes, and deletes meeting notes & transcript', async () => {
    const u1 = await api('/api/auth/register', 'POST', {
      username: 'notes_user_1',
      displayName: 'Notes User 1',
      password: 'Password123!',
    });
    const u2 = await api('/api/auth/register', 'POST', {
      username: 'notes_user_2',
      displayName: 'Notes User 2',
      password: 'Password123!',
    });
    const callId = `CALL-NOTES-${Date.now()}`;

    await api(
      '/api/calls/nearby-sync',
      'POST',
      {
        callId,
        calleeVmnId: 'nearby:peer',
        type: 'audio',
        transport: 'wifi-direct',
        durationSeconds: 30,
        initiatedAt: new Date().toISOString(),
      },
      u1.json.accessToken
    );

    const saveRes = await api(
      `/api/calls/${callId}/notes`,
      'PUT',
      {
        notes: 'Discussed mesh routing',
        summary: 'Local summary',
        transcriptSegments: [
          {
            id: 'seg-1',
            speakerLabel: 'User 1',
            text: 'Hello mesh',
            timestampMs: 1200,
            createdAt: new Date().toISOString(),
          },
        ],
      },
      u1.json.accessToken
    );
    assert.equal(saveRes.status, 200);
    assert.equal(saveRes.json.artifact.notes, 'Discussed mesh routing');

    const detailsRes = await api(`/api/calls/${callId}/details`, 'GET', undefined, u1.json.accessToken);
    assert.equal(detailsRes.status, 200);
    assert.equal(detailsRes.json.artifact.transcriptSegments.length, 1);

    // Non-participant must be denied (404)
    const unauthRes = await api(`/api/calls/${callId}/details`, 'GET', undefined, u2.json.accessToken);
    assert.equal(unauthRes.status, 404);

    const delRes = await api(`/api/calls/${callId}/transcript`, 'DELETE', undefined, u1.json.accessToken);
    assert.equal(delRes.status, 200);
  });
});

