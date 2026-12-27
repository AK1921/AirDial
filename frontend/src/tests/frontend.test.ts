import { describe, expect, it } from 'vitest';
import { getOrCreateDeviceId, setTokens, getTokens, clearTokens } from '../services/api';
import { LocalCallRecorder } from '../services/recorder';
import { VoiceNoteRecorder } from '../services/voiceNoteRecorder';
import {
  formatTimestampMs,
  generateLocalExtractiveSummary,
} from '../services/transcriptionService';
import {
  decryptGroupText,
  encryptGroupText,
  generateGroupRoomKey,
  importGroupRoomKey,
} from '../services/groupRoomService';
import { VmnWebRtcEngine } from '../services/webrtc';
import { bluetoothBridge, wifiDirectBridge } from '../services/capacitorBridge';
import {
  buildHandshakePayload,
  computeCommitHash,
  decryptBluetoothPayload,
  decryptWithCounter,
  deriveDirectionalSession,
  encryptBluetoothPayload,
  encryptWithCounter,
  generateEphemeralKeyPair,
  transitionHandshakeState,
  verifyAndDeriveSession,
  verifyCommitReveal,
} from '../services/bluetoothCrypto';
import { VmnBluetoothManager } from '../services/bluetoothService';
import { resolveConversationId } from '../utils/conversationId';
import { computeRotatingEphemeralId } from '../services/localIdentity';
import {
  FragmentReassembler,
  fragmentPayload,
  sendFragmentsWithAck,
} from '../services/bluetoothFragmenter';

describe('VMN Frontend Core Services', () => {
  it('generates and persists a device ID and manages auth tokens', () => {
    const id1 = getOrCreateDeviceId();
    const id2 = getOrCreateDeviceId();
    expect(id1).toBe(id2);
    expect(id1.startsWith('web-')).toBe(true);

    setTokens('acc-123', 'ref-456');
    expect(getTokens()).toEqual({ accessToken: 'acc-123', refreshToken: 'ref-456' });
    clearTokens();
    expect(getTokens()).toEqual({ accessToken: null, refreshToken: null });
  });

  it('honestly reports native Bluetooth and Wi-Fi Direct as unsupported in web browser', async () => {
    const bt = await bluetoothBridge.checkAvailability();
    const wf = await wifiDirectBridge.checkAvailability();
    expect(bt.supported).toBe(false);
    expect(wf.supported).toBe(false);
  });

  it('instantiates LocalCallRecorder without throwing', () => {
    const rec = new LocalCallRecorder();
    expect(typeof rec.isSupported()).toBe('boolean');
  });
});

describe('VMN Bluetooth Security & Manager', () => {
  it('derives identical AES-256-GCM session keys and 6-digit SAS codes for two peers', async () => {
    const aliceKeys = await generateEphemeralKeyPair();
    const bobKeys = await generateEphemeralKeyPair();

    const aliceHs = buildHandshakePayload({
      vmnId: 'VMN-ALICE',
      username: 'user1',
      displayName: 'User One',
      deviceType: 'Android',
      keyPair: aliceKeys,
    });
    const bobHs = buildHandshakePayload({
      vmnId: 'VMN-BOB',
      username: 'user2',
      displayName: 'User Two',
      deviceType: 'Laptop / Web',
      keyPair: bobKeys,
    });

    const aliceSession = await verifyAndDeriveSession({
      localKeyPair: aliceKeys,
      remote: bobHs,
      seenNonces: new Set(),
    });
    const bobSession = await verifyAndDeriveSession({
      localKeyPair: bobKeys,
      remote: aliceHs,
      seenNonces: new Set(),
    });

    expect(aliceSession.sasCode).toMatch(/^\d{6}$/);
    expect(aliceSession.sasCode).toBe(bobSession.sasCode);

    const enc = await encryptBluetoothPayload(aliceSession.sessionKey, 'Hello over BLE!');
    const dec = await decryptBluetoothPayload(bobSession.sessionKey, enc.iv, enc.ct);
    expect(dec).toBe('Hello over BLE!');
  });

  it('blocks replayed handshakes and expired timestamps', async () => {
    const aliceKeys = await generateEphemeralKeyPair();
    const bobKeys = await generateEphemeralKeyPair();
    const seen = new Set<string>();

    const bobHs = buildHandshakePayload({
      vmnId: 'VMN-BOB',
      username: 'user2',
      displayName: 'User Two',
      deviceType: 'Android',
      keyPair: bobKeys,
    });

    await verifyAndDeriveSession({ localKeyPair: aliceKeys, remote: bobHs, seenNonces: seen });
    await expect(
      verifyAndDeriveSession({ localKeyPair: aliceKeys, remote: bobHs, seenNonces: seen })
    ).rejects.toThrow(/replay/i);

    const staleHs = { ...bobHs, nonce: 'fresh-nonce', timestamp: Date.now() - 300_000 };
    await expect(
      verifyAndDeriveSession({ localKeyPair: aliceKeys, remote: staleHs, seenNonces: seen })
    ).rejects.toThrow(/expired/i);
  });

  it('honestly reports unsupported capabilities and rejects discovery when Web Bluetooth is absent', async () => {
    const mgr = new VmnBluetoothManager();
    const caps = await mgr.getCapabilities();
    expect(caps.supported).toBe(false);
    expect(caps.canAdvertise).toBe(false);
    await expect(mgr.discoverNearbyDevices()).rejects.toThrow(/not supported/i);
  });

  it('Phase 2: resolves both VMN pair and nearby fingerprint conversationIds + rotating ephemeral IDs', async () => {
    expect(resolveConversationId('AIR-2222-3333', 'AIR-1111-0000')).toBe(
      'AIR-1111-0000::AIR-2222-3333'
    );
    expect(resolveConversationId('nearby:bbbb', 'nearby:aaaa')).toBe('nearby:aaaa:bbbb');

    const e1 = await computeRotatingEphemeralId('fp-123', 1_700_000_000_000);
    const e2 = await computeRotatingEphemeralId('fp-123', 1_700_000_000_000 + 60_000);
    const e3 = await computeRotatingEphemeralId('fp-123', 1_700_000_000_000 + 20 * 60_000);
    expect(e1).toHaveLength(12);
    expect(e1).toBe(e2);
    expect(e1).not.toBe(e3);
  });

  it('Phase 3: verifies ZRTP commit-reveal, per-direction keys, monotonic counter replay rejection, and state machine', async () => {
    const aliceKeys = await generateEphemeralKeyPair();
    const bobKeys = await generateEphemeralKeyPair();

    const commitHash = await computeCommitHash(aliceKeys.publicKeyB64, aliceKeys.nonce);
    const valid = await verifyCommitReveal(
      { kind: 'vmn-bt-commit', v: 2, commitHash, fingerprint: 'fpA' },
      { kind: 'vmn-bt-reveal', v: 2, publicKey: aliceKeys.publicKeyB64, nonce: aliceKeys.nonce, fingerprint: 'fpA' }
    );
    expect(valid).toBe(true);

    const tampered = await verifyCommitReveal(
      { kind: 'vmn-bt-commit', v: 2, commitHash, fingerprint: 'fpA' },
      { kind: 'vmn-bt-reveal', v: 2, publicKey: bobKeys.publicKeyB64, nonce: aliceKeys.nonce, fingerprint: 'fpA' }
    );
    expect(tampered).toBe(false);

    const aliceSession = await deriveDirectionalSession({
      role: 'initiator',
      localKeyPair: aliceKeys,
      localFingerprint: 'fpA',
      remotePublicKeyB64: bobKeys.publicKeyB64,
      remoteNonce: bobKeys.nonce,
      remoteFingerprint: 'fpB',
    });
    const bobSession = await deriveDirectionalSession({
      role: 'responder',
      localKeyPair: bobKeys,
      localFingerprint: 'fpB',
      remotePublicKeyB64: aliceKeys.publicKeyB64,
      remoteNonce: aliceKeys.nonce,
      remoteFingerprint: 'fpA',
    });

    expect(aliceSession.sasCode).toBe(bobSession.sasCode);

    const frame1 = await encryptWithCounter(aliceSession, 'Msg 1');
    expect(await decryptWithCounter(bobSession, frame1.counter, frame1.iv, frame1.ct)).toBe('Msg 1');

    // Replay of counter=1 must be rejected
    await expect(
      decryptWithCounter(bobSession, frame1.counter, frame1.iv, frame1.ct)
    ).rejects.toThrow(/replay/i);

    // Handshake state machine transitions
    let st = transitionHandshakeState('idle', 'discovered');
    st = transitionHandshakeState(st, 'connecting');
    st = transitionHandshakeState(st, 'keyExchange');
    st = transitionHandshakeState(st, 'sasPending');
    st = transitionHandshakeState(st, 'approved');
    st = transitionHandshakeState(st, 'active');
    expect(st).toBe('active');
    expect(() => transitionHandshakeState('idle', 'active')).toThrow(/Invalid handshake/);
  });

  it('Phase 4: fragments payloads, reassembles out-of-order & duplicate chunks, and retries on simulated loss', async () => {
    const payload = 'Hello AirDial! '.repeat(25);
    const packets = fragmentPayload('MSG-FRAG-1', payload, 32);
    expect(packets.length).toBeGreaterThan(3);

    // Out-of-order + duplicate delivery
    const reassembler = new FragmentReassembler();
    const shuffled = [...packets].reverse();
    let finalOut: string | undefined;
    for (const pkt of shuffled) {
      const r1 = reassembler.push(pkt);
      if (r1.complete) finalOut = r1.payload;
      // Push duplicate after
      const r2 = reassembler.push(pkt);
      if (r2.complete) finalOut = r2.payload;
    }
    expect(finalOut).toBe(payload);

    // Simulated packet loss on first attempt, ACK on retry
    const attempts = new Map<number, number>();
    const ok = await sendFragmentsWithAck(
      packets.slice(0, 3),
      async (pkt) => {
        const count = (attempts.get(pkt.seq) || 0) + 1;
        attempts.set(pkt.seq, count);
        return count >= 2; // fail first, succeed second
      },
      2,
      5
    );
    expect(ok).toBe(true);
  });

  it('Phase 5: instantiates VmnWebRtcEngine with custom local signaling transport', () => {
    const engine = new VmnWebRtcEngine(
      {
        onLocalStream: () => undefined,
        onRemoteStream: () => undefined,
        onMediaConnected: () => undefined,
        onReconnecting: () => undefined,
        onFailed: () => undefined,
      },
      {
        sendOffer: () => undefined,
        sendAnswer: () => undefined,
        sendIceCandidate: () => undefined,
        sendMediaVerified: () => undefined,
        sendReconnecting: () => undefined,
        fetchIceServers: async () => [],
      }
    );
    expect(engine).toBeTruthy();
  });

  it('queues early WebRTC offers and ICE candidates safely before peer connection initializes', async () => {
    const engine = new VmnWebRtcEngine({
      onLocalStream: () => undefined,
      onRemoteStream: () => undefined,
      onMediaConnected: () => undefined,
      onReconnecting: () => undefined,
      onFailed: () => undefined,
    });
    await expect(engine.handleOffer({ type: 'offer', sdp: 'v=0' })).resolves.toBeUndefined();
    await expect(
      engine.handleIceCandidate({ candidate: 'candidate:1 1 udp 1 127.0.0.1 9 typ host' })
    ).resolves.toBeUndefined();
    engine.cleanup();
  });

  it('encrypts and decrypts group room messages with exported AES-256-GCM key and instantiates VoiceNoteRecorder', async () => {
    const vn = new VoiceNoteRecorder();
    expect(typeof vn.isSupported()).toBe('boolean');

    const { exportedB64 } = await generateGroupRoomKey();
    const imported = await importGroupRoomKey(exportedB64);
    const enc = await encryptGroupText(imported, 'Hello Encrypted Room!');
    const dec = await decryptGroupText(imported, enc.iv, enc.ct);
    expect(dec).toBe('Hello Encrypted Room!');
  });

  it('formats timestamps, generates local extractive summary, and supports hold state on VmnWebRtcEngine', () => {
    expect(formatTimestampMs(65000)).toBe('01:05');
    const summary = generateLocalExtractiveSummary([
      {
        id: '1',
        speakerLabel: 'Alice',
        text: 'We will schedule the release tomorrow.',
        timestampMs: 5000,
        createdAt: new Date().toISOString(),
      },
    ]);
    expect(summary).toContain('Local Extractive Summary');
    expect(summary).toContain('Potential Action Items');

    const engine = new VmnWebRtcEngine({
      onLocalStream: () => undefined,
      onRemoteStream: () => undefined,
      onMediaConnected: () => undefined,
      onReconnecting: () => undefined,
      onFailed: () => undefined,
    });
    expect(() => engine.setHeld(true)).not.toThrow();
    expect(() => engine.setHeld(false)).not.toThrow();
    engine.cleanup();
  });
});

