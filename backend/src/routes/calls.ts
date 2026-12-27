import crypto from 'crypto';
import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { env } from '../config/env';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { CallRecord } from '../models/CallRecord';
import { MeetingArtifact } from '../models/MeetingArtifact';
import { RecordingAudit } from '../models/RecordingAudit';
import { User } from '../models/User';
import { logAudit } from '../services/auditService';
import { getSystemConfig } from '../services/configService';
import { createVoicemailAssistant } from '../services/openRingService';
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

router.post('/room-sync', requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    callId: z.string().min(4).max(128),
    roomId: z.string().min(2).max(128),
    durationSeconds: z.number().min(0).max(86400),
    initiatedAt: z.string(),
    endedAt: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid room call record' });
    return;
  }

  const data = parsed.data;
  const existing = await CallRecord.findOne({ callId: data.callId });
  if (existing) {
    res.json({ call: existing, deduplicated: true });
    return;
  }

  const record = await CallRecord.create({
    callId: data.callId,
    callerVmnId: req.auth!.vmnId,
    calleeVmnId: data.roomId,
    type: 'video',
    state: 'ended',
    transport: 'internet-webrtc',
    initiatedAt: new Date(data.initiatedAt),
    mediaVerifiedAt: new Date(data.initiatedAt),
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

router.post('/voicemail-fallback', requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    callId: z.string().min(4).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid callId is required' });
    return;
  }

  const config = await getSystemConfig();
  if (!config.featureFlags?.enableAiVoicemail && !env.enableAiVoicemail) {
    res.status(403).json({ error: 'AI Voicemail feature is disabled' });
    return;
  }

  const myVmnId = req.auth!.vmnId;
  const call = await CallRecord.findOne({ callId: parsed.data.callId });
  if (!call || call.callerVmnId !== myVmnId) {
    res.status(404).json({ error: 'Outgoing call record not found' });
    return;
  }

  const callee = await User.findOne({ vmnId: call.calleeVmnId }).select('displayName');

  try {
    const session = await createVoicemailAssistant({
      callId: call.callId,
      callerVmnId: myVmnId,
      calleeVmnId: call.calleeVmnId,
      calleeName: callee?.displayName,
    });

    await logAudit({
      category: 'call',
      action: 'ai_voicemail_fallback',
      actorVmnId: myVmnId,
      targetVmnId: call.calleeVmnId,
      details: { callId: call.callId, assistantId: session.assistantId },
    });

    res.json({ ok: true, session });
  } catch (err) {
    res.status(503).json({
      error: err instanceof Error ? err.message : 'OpenRing AI Voicemail service unavailable',
    });
  }
});

router.get('/:callId/details', requireAuth, async (req: AuthenticatedRequest, res) => {
  const myVmnId = req.auth!.vmnId;
  const callId = String(req.params.callId || '').trim();
  const call = await CallRecord.findOne({
    callId,
    $or: [{ callerVmnId: myVmnId }, { calleeVmnId: myVmnId }],
  });
  if (!call) {
    res.status(404).json({ error: 'Call record not found' });
    return;
  }

  const [artifact, recordings] = await Promise.all([
    MeetingArtifact.findOne({ callId }),
    RecordingAudit.find({ callId, ownerVmnId: myVmnId }).sort({ startedAt: -1 }),
  ]);

  res.json({
    call,
    artifact: artifact || {
      callId,
      participants: [call.callerVmnId, call.calleeVmnId],
      notes: '',
      summary: '',
      transcriptSegments: [],
    },
    recordings,
  });
});

router.put('/:callId/notes', requireAuth, async (req: AuthenticatedRequest, res) => {
  const myVmnId = req.auth!.vmnId;
  const callId = String(req.params.callId || '').trim();
  const call = await CallRecord.findOne({
    callId,
    $or: [{ callerVmnId: myVmnId }, { calleeVmnId: myVmnId }],
  });
  if (!call) {
    res.status(404).json({ error: 'Call record not found' });
    return;
  }

  const schema = z.object({
    notes: z.string().max(50000).optional(),
    summary: z.string().max(20000).optional(),
    transcriptSegments: z
      .array(
        z.object({
          id: z.string().min(1).max(128),
          speakerLabel: z.string().min(1).max(80),
          text: z.string().min(1).max(4000),
          timestampMs: z.number().min(0),
          createdAt: z.string().min(1).max(64),
        })
      )
      .max(5000)
      .optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid meeting notes/transcript payload' });
    return;
  }

  const updateSet: Record<string, unknown> = {
    participants: [call.callerVmnId, call.calleeVmnId],
    updatedByVmnId: myVmnId,
  };
  if (parsed.data.notes !== undefined) updateSet.notes = parsed.data.notes;
  if (parsed.data.summary !== undefined) updateSet.summary = parsed.data.summary;
  if (parsed.data.transcriptSegments !== undefined) {
    updateSet.transcriptSegments = parsed.data.transcriptSegments;
  }

  const artifact = await MeetingArtifact.findOneAndUpdate(
    { callId },
    { $set: updateSet },
    { new: true, upsert: true }
  );

  res.json({ ok: true, artifact });
});

router.delete('/:callId/transcript', requireAuth, async (req: AuthenticatedRequest, res) => {
  const myVmnId = req.auth!.vmnId;
  const callId = String(req.params.callId || '').trim();
  const call = await CallRecord.findOne({
    callId,
    $or: [{ callerVmnId: myVmnId }, { calleeVmnId: myVmnId }],
  });
  if (!call) {
    res.status(404).json({ error: 'Call record not found' });
    return;
  }

  await MeetingArtifact.findOneAndUpdate(
    { callId },
    { $set: { transcriptSegments: [], summary: '', updatedByVmnId: myVmnId } }
  );

  await logAudit({
    category: 'call',
    action: 'transcript_deleted',
    actorVmnId: myVmnId,
    details: { callId },
  });

  res.json({ ok: true });
});

export default router;

