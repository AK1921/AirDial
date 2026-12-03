import os from 'os';
import { Router } from 'express';
import { z } from 'zod';
import { isDatabaseConnected } from '../config/db';
import { env } from '../config/env';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth';
import { AuditLog } from '../models/AuditLog';
import { CallRecord } from '../models/CallRecord';
import { Message } from '../models/Message';
import { RecordingAudit } from '../models/RecordingAudit';
import { Session } from '../models/Session';
import { UsageLedger } from '../models/UsageLedger';
import { User } from '../models/User';
import { logAudit } from '../services/auditService';
import { getSystemConfig } from '../services/configService';
import { getPeriodKeys } from '../services/usageService';
import { getActiveSocketStats } from '../socket/signaling';

const router = Router();

router.use(requireAuth, requireRole('admin'));

router.get('/overview', async (_req, res) => {
  const { dayKey, monthKey } = getPeriodKeys();
  const activeCallStates = ['initiating', 'ringing', 'connecting', 'connected', 'reconnecting'];

  const [
    totalUsers,
    activeSessions,
    activeCalls,
    dailyUsageAgg,
    monthlyUsageAgg,
    iceStatsAgg,
    pendingMessagesCount,
    pendingMessagesSizeAgg,
    notificationFailuresCount,
    config,
  ] = await Promise.all([
    User.countDocuments(),
    Session.countDocuments({ revokedAt: null, expiresAt: { $gt: new Date() } }),
    CallRecord.countDocuments({ state: { $in: activeCallStates } }),
    UsageLedger.aggregate([
      { $match: { periodType: 'daily', periodKey: dayKey } },
      {
        $group: {
          _id: null,
          outgoingStarts: { $sum: '$outgoingStarts' },
          connectedSeconds: { $sum: '$connectedSeconds' },
        },
      },
    ]),
    UsageLedger.aggregate([
      { $match: { periodType: 'monthly', periodKey: monthKey } },
      {
        $group: {
          _id: null,
          outgoingStarts: { $sum: '$outgoingStarts' },
          connectedSeconds: { $sum: '$connectedSeconds' },
        },
      },
    ]),
    CallRecord.aggregate([
      { $match: { state: 'ended' } },
      { $group: { _id: '$iceType', count: { $sum: 1 } } },
    ]),
    Message.countDocuments({ status: { $in: ['queued', 'sent'] } }),
    Message.aggregate([
      { $match: { status: { $in: ['queued', 'sent'] } } },
      { $group: { _id: null, bytes: { $sum: '$payloadSizeBytes' } } },
    ]),
    AuditLog.countDocuments({ category: 'notification', severity: 'warn' }),
    getSystemConfig(),
  ]);

  const socketStats = getActiveSocketStats();
  const mem = process.memoryUsage();
  const iceMap = new Map(iceStatsAgg.map((i) => [i._id, i.count]));

  res.json({
    deploymentMode: env.deploymentMode,
    paidInfrastructureEnabled: env.enablePaidInfrastructure,
    backendStatus: 'healthy',
    databaseStatus: isDatabaseConnected() ? 'connected' : 'disconnected',
    stunConfigured: env.stunUrls.length > 0,
    turnConfigured: env.turnUrls.length > 0,
    activeSocketConnections: socketStats.connectedSockets,
    onlineUsersCount: socketStats.onlineUsers,
    activeSessions,
    totalUsers,
    activeCalls,
    usage: {
      dayKey,
      monthKey,
      dailyOutgoingStarts: dailyUsageAgg[0]?.outgoingStarts || 0,
      dailyConnectedSeconds: dailyUsageAgg[0]?.connectedSeconds || 0,
      monthlyOutgoingStarts: monthlyUsageAgg[0]?.outgoingStarts || 0,
      monthlyConnectedSeconds: monthlyUsageAgg[0]?.connectedSeconds || 0,
    },
    webrtc: {
      directCalls: iceMap.get('direct') || 0,
      turnRelayedCalls: iceMap.get('turn') || 0,
      unknownIceCalls: iceMap.get('unknown') || 0,
    },
    messaging: {
      pendingQueueCount: pendingMessagesCount,
      pendingQueueBytes: pendingMessagesSizeAgg[0]?.bytes || 0,
    },
    notifications: {
      failuresLogged: notificationFailuresCount,
      vapidConfigured: Boolean(env.vapidPublicKey && env.vapidPrivateKey) || env.nodeEnv !== 'production',
      fcmConfigured: Boolean(env.fcmServiceAccountPath),
    },
    system: {
      uptimeSeconds: Math.floor(process.uptime()),
      rssBytes: mem.rss,
      heapUsedBytes: mem.heapUsed,
      osTotalMemBytes: os.totalmem(),
      osFreeMemBytes: os.freemem(),
      cpuCount: os.cpus().length,
      loadAvg: os.loadavg(),
    },
    config,
  });
});

router.get('/users', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const filter: Record<string, unknown> = {};
  if (q) {
    const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ vmnId: regex }, { username: regex }, { displayName: regex }];
  }
  const users = await User.find(filter)
    .sort({ createdAt: -1 })
    .limit(100)
    .select('vmnId username displayName role availabilityStatus isSuspended createdAt');
  res.json({ users });
});

router.patch('/users/:vmnId/suspend', async (req: AuthenticatedRequest, res) => {
  const schema = z.object({ isSuspended: z.boolean() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request' });
    return;
  }

  const user = await User.findOneAndUpdate(
    { vmnId: req.params.vmnId },
    { $set: { isSuspended: parsed.data.isSuspended } },
    { new: true }
  ).select('vmnId username isSuspended');

  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  if (parsed.data.isSuspended) {
    await Session.updateMany({ vmnId: user.vmnId, revokedAt: null }, { $set: { revokedAt: new Date() } });
  }

  await logAudit({
    category: 'admin',
    action: parsed.data.isSuspended ? 'user_suspended' : 'user_unsuspended',
    actorVmnId: req.auth!.vmnId,
    targetVmnId: user.vmnId,
    severity: 'warn',
  });

  res.json({ user });
});

router.get('/devices', async (_req, res) => {
  const sessions = await Session.find({ revokedAt: null, expiresAt: { $gt: new Date() } })
    .sort({ lastActiveAt: -1 })
    .limit(100)
    .select('vmnId deviceId deviceName platform lastActiveAt createdAt');
  res.json({ sessions });
});

router.delete('/devices/:sessionId', async (req: AuthenticatedRequest, res) => {
  const session = await Session.findByIdAndUpdate(
    req.params.sessionId,
    { $set: { revokedAt: new Date() } },
    { new: true }
  );
  if (!session) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  await logAudit({
    category: 'admin',
    action: 'admin_revoked_device',
    actorVmnId: req.auth!.vmnId,
    targetVmnId: session.vmnId,
    deviceId: session.deviceId,
    severity: 'warn',
  });
  res.json({ ok: true });
});

router.get('/calls', async (_req, res) => {
  const calls = await CallRecord.find().sort({ initiatedAt: -1 }).limit(100);
  res.json({ calls });
});

router.get('/recordings', async (_req, res) => {
  const recordings = await RecordingAudit.find().sort({ startedAt: -1 }).limit(100);
  res.json({ recordings });
});

router.get('/audit-logs', async (req, res) => {
  const category = req.query.category ? String(req.query.category) : undefined;
  const filter = category ? { category } : {};
  const logs = await AuditLog.find(filter).sort({ createdAt: -1 }).limit(150);
  res.json({ logs });
});

router.get('/config', async (_req, res) => {
  const config = await getSystemConfig();
  res.json({ config });
});

router.patch('/config', async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    limits: z
      .object({
        outgoingCallsDay: z.number().int().min(1).max(1000).optional(),
        outgoingCallsMonth: z.number().int().min(1).max(10000).optional(),
        connectedMinutesDay: z.number().int().min(1).max(1440).optional(),
        connectedMinutesMonth: z.number().int().min(1).max(43200).optional(),
        audioCallMaxMinutes: z.number().int().min(1).max(240).optional(),
        videoCallMaxMinutes: z.number().int().min(1).max(240).optional(),
        simultaneousCalls: z.number().int().min(1).max(5).optional(),
        groupCallsEnabled: z.boolean().optional(),
      })
      .optional(),
    storageSafeguards: z
      .object({
        maxPendingMessages: z.number().int().min(10).max(50000).optional(),
        pendingSizeMb: z.number().int().min(1).max(500).optional(),
        queueRetentionDays: z.number().int().min(1).max(365).optional(),
        localRecordingWarnMb: z.number().int().min(50).max(10000).optional(),
      })
      .optional(),
    maintenanceMode: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid config update' });
    return;
  }

  const config = await getSystemConfig();
  if (parsed.data.limits) {
    config.limits = { ...config.limits, ...parsed.data.limits };
  }
  if (parsed.data.storageSafeguards) {
    config.storageSafeguards = { ...config.storageSafeguards, ...parsed.data.storageSafeguards };
  }
  if (parsed.data.maintenanceMode !== undefined) {
    config.maintenanceMode = parsed.data.maintenanceMode;
  }
  config.updatedByVmnId = req.auth!.vmnId;
  await config.save();

  await logAudit({
    category: 'admin',
    action: 'system_config_updated',
    actorVmnId: req.auth!.vmnId,
    severity: 'warn',
  });

  res.json({ config });
});

export default router;

