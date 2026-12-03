import crypto from 'crypto';
import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { env } from '../config/env';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { CallRecord } from '../models/CallRecord';
import { RecordingAudit } from '../models/RecordingAudit';
import { logAudit } from '../services/auditService';
import { getUserUsageSummary } from '../services/usageService';

const router = Router();

router.get('/history', requireAuth, async (req: AuthenticatedRequest, res) => {
  const myVmnId = req.auth!.vmnId;
  const limit = Math.min(Number(req.query.limit || 50), 100);
  const calls = await CallRecord.find({
    $or: [{ callerVmnId: myVmnId }, { calleeVmnId: myVmnId }],
  })
    .sort({ initiatedAt: -1 })
    .limit(limit);

  res.json({ calls });
});

router.get('/pending', requireAuth, async (req: AuthenticatedRequest, res) => {
  const myVmnId = req.auth!.vmnId;
  const cutoff = new Date(Date.now() - 50_000);
  const pending = await CallRecord.findOne({
    calleeVmnId: myVmnId,
    state: 'ringing',
    initiatedAt: { $gte: cutoff },
  }).sort({ initiatedAt: -1 });

  res.json({ pending });
});

router.get('/usage', requireAuth, async (req: AuthenticatedRequest, res) => {
  const usage = await getUserUsageSummary(req.auth!.vmnId);
  res.json({ usage });
});

router.get('/ice-config', requireAuth, (req: AuthenticatedRequest, res) => {
  const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [];
  if (env.stunUrls.length > 0) {
    iceServers.push({ urls: env.stunUrls });
  }
  if (env.turnUrls.length > 0 && env.turnStaticSecret) {
    // Generate 1-hour short-lived coturn REST HMAC credentials
    const expiry = Math.floor(Date.now() / 1000) + 3600;
    const username = `${expiry}:${req.auth!.vmnId}`;
    const credential = crypto
      .createHmac('sha1', env.turnStaticSecret)
      .update(username)
      .digest('base64');
    iceServers.push({ urls: env.turnUrls, username, credential });
  } else if (env.turnUrls.length > 0 && env.turnUsername && env.turnCredential) {
    iceServers.push({
      urls: env.turnUrls,
      username: env.turnUsername,
      credential: env.turnCredential,
    });
  }
  res.json({ iceServers });
});

router.post('/nearby-sync', requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    callId: z.string().min(4).max(128),
    calleeVmnId: z.string().min(2).max(128),
    type: z.enum(['audio', 'video']).default('audio'),
    transport: z.enum(['wifi-direct', 'bluetooth']),
    durationSeconds: z.number().min(0).max(86400),
    mediaVerifiedAt: z.string().optional(),
    initiatedAt: z.string(),
    endedAt: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid nearby call record' });
    return;
  }

  const data = parsed.data;
  const existing = await CallRecord.findOne({ callId: data.callId });
  if (existing) {
    res.json({ call: existing, deduplicated: true });
    return;
  }

  // Offline/nearby calls never count against free-tier UsageLedger (billedSeconds = 0)
  const record = await CallRecord.create({
    callId: data.callId,
    callerVmnId: req.auth!.vmnId,
    calleeVmnId: data.calleeVmnId,
    type: data.type,
    state: 'ended',
    transport: data.transport,
    initiatedAt: new Date(data.initiatedAt),
    mediaVerifiedAt: data.mediaVerifiedAt ? new Date(data.mediaVerifiedAt) : new Date(data.initiatedAt),
    endedAt: data.endedAt ? new Date(data.endedAt) : new Date(),
    durationSeconds: data.durationSeconds,
    billedSeconds: 0,
    iceType: 'direct',
  });

  res.status(201).json({ call: record });
});

router.post('/recording-audit', requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    action: z.enum(['start', 'stop', 'delete']),
    recordingId: z.string().optional(),
    callId: z.string().min(4),
    peerVmnId: z.string().min(4),
    mediaType: z.enum(['audio', 'video']).default('audio'),
    platform: z.enum(['web', 'android']).default('web'),
    durationSeconds: z.number().min(0).optional(),
    fileSizeBytes: z.number().min(0).optional(),
    consentGivenBy: z.array(z.string()).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid recording audit payload' });
    return;
  }

  const data = parsed.data;
  const myVmnId = req.auth!.vmnId;

  if (data.action === 'start') {
    const recordingId = data.recordingId || uuidv4();
    const record = await RecordingAudit.create({
      recordingId,
      callId: data.callId,
      ownerVmnId: myVmnId,
      peerVmnId: data.peerVmnId,
      mediaType: data.mediaType,
      consentGivenBy: data.consentGivenBy || [myVmnId],
      platform: data.platform,
      status: 'active',
    });
    await logAudit({
      category: 'recording',
      action: 'recording_started',
      actorVmnId: myVmnId,
      targetVmnId: data.peerVmnId,
      details: { recordingId, callId: data.callId, mediaType: data.mediaType },
    });
    res.status(201).json({ recording: record });
    return;
  }

  if (!data.recordingId) {
    res.status(400).json({ error: 'recordingId is required for stop/delete' });
    return;
  }

  const existing = await RecordingAudit.findOne({
    recordingId: data.recordingId,
    ownerVmnId: myVmnId,
  });
  if (!existing) {
    res.status(404).json({ error: 'Recording audit record not found' });
    return;
  }

  if (data.action === 'stop') {
    existing.status = 'stopped';
    existing.stoppedAt = new Date();
    if (data.durationSeconds !== undefined) existing.durationSeconds = data.durationSeconds;
    if (data.fileSizeBytes !== undefined) existing.fileSizeBytes = data.fileSizeBytes;
    await existing.save();
  } else {
    existing.status = 'deleted';
    existing.deletedAt = new Date();
    await existing.save();
  }

  await logAudit({
    category: 'recording',
    action: data.action === 'stop' ? 'recording_stopped' : 'recording_deleted',
    actorVmnId: myVmnId,
    targetVmnId: existing.peerVmnId,
    details: { recordingId: existing.recordingId, callId: existing.callId },
  });

  res.json({ recording: existing });
});

router.get('/recording-audit', requireAuth, async (req: AuthenticatedRequest, res) => {
  const recordings = await RecordingAudit.find({ ownerVmnId: req.auth!.vmnId })
    .sort({ startedAt: -1 })
    .limit(50);
  res.json({ recordings });
});

export default router;

