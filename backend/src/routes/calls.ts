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

router.get('/ice-config', requireAuth, (_req, res) => {
  const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [];
  if (env.stunUrls.length > 0) {
    iceServers.push({ urls: env.stunUrls });
  }
  if (env.turnUrls.length > 0 && env.turnUsername && env.turnCredential) {
    iceServers.push({
      urls: env.turnUrls,
      username: env.turnUsername,
      credential: env.turnCredential,
    });
  }
  res.json({ iceServers });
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

