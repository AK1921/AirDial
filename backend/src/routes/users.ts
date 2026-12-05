import { Router } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { userSearchLimiter } from '../middleware/rateLimit';
import { User } from '../models/User';
import { logAudit } from '../services/auditService';
import { getSystemConfig } from '../services/configService';
import { getUserUsageSummary } from '../services/usageService';

const router = Router();

router.get('/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = await User.findById(req.auth!.sub);
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  const usage = await getUserUsageSummary(user.vmnId);
  res.json({
    user: {
      id: user._id,
      vmnId: user.vmnId,
      username: user.username,
      displayName: user.displayName,
      profileImage: user.profileImage,
      bio: user.bio,
      availabilityStatus: user.availabilityStatus,
      email: user.email,
      phoneNumber: user.phoneNumber,
      role: user.role,
      e2eePublicKey: user.e2eePublicKey,
      privacyPreferences: user.privacyPreferences,
      notificationPreferences: user.notificationPreferences,
      blockedVmnIds: user.blockedVmnIds,
      createdAt: user.createdAt,
    },
    usage,
  });
});

router.patch('/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    displayName: z.string().min(1).max(64).optional(),
    profileImage: z.string().max(2048).optional(),
    bio: z.string().max(240).optional(),
    availabilityStatus: z.enum(['online', 'away', 'busy', 'offline']).optional(),
    email: z.string().email().optional().or(z.literal('')),
    phoneNumber: z.string().max(24).optional().or(z.literal('')),
    e2eePublicKey: z.string().max(2048).optional(),
    privacyPreferences: z
      .object({
        showOnlineStatus: z.boolean().optional(),
        showReadReceipts: z.boolean().optional(),
        allowCallsFrom: z.enum(['everyone', 'contacts']).optional(),
        allowMessagesFrom: z.enum(['everyone', 'contacts']).optional(),
        showMessagePreviewInNotifications: z.boolean().optional(),
      })
      .optional(),
    notificationPreferences: z
      .object({
        callsEnabled: z.boolean().optional(),
        messagesEnabled: z.boolean().optional(),
        soundEnabled: z.boolean().optional(),
        vibrationEnabled: z.boolean().optional(),
        ringtone: z.string().max(64).optional(),
        messageSound: z.string().max(64).optional(),
        quietHoursEnabled: z.boolean().optional(),
        quietHoursStart: z.string().max(8).optional(),
        quietHoursEnd: z.string().max(8).optional(),
        doNotDisturb: z.boolean().optional(),
      })
      .optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile update', details: parsed.error.flatten() });
    return;
  }

  const user = await User.findById(req.auth!.sub);
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  const data = parsed.data;
  if (data.displayName !== undefined) user.displayName = data.displayName;
  if (data.profileImage !== undefined) user.profileImage = data.profileImage;
  if (data.bio !== undefined) user.bio = data.bio;
  if (data.availabilityStatus !== undefined) user.availabilityStatus = data.availabilityStatus;
  if (data.email !== undefined) user.email = data.email || undefined;
  if (data.phoneNumber !== undefined) user.phoneNumber = data.phoneNumber || undefined;
  if (data.e2eePublicKey !== undefined) user.e2eePublicKey = data.e2eePublicKey;
  if (data.privacyPreferences) {
    user.privacyPreferences = { ...user.privacyPreferences, ...data.privacyPreferences };
  }
  if (data.notificationPreferences) {
    user.notificationPreferences = {
      ...user.notificationPreferences,
      ...data.notificationPreferences,
    };
  }

  await user.save();
  res.json({
    user: {
      id: user._id,
      vmnId: user.vmnId,
      username: user.username,
      displayName: user.displayName,
      profileImage: user.profileImage,
      bio: user.bio,
      availabilityStatus: user.availabilityStatus,
      email: user.email,
      phoneNumber: user.phoneNumber,
      role: user.role,
      e2eePublicKey: user.e2eePublicKey,
      privacyPreferences: user.privacyPreferences,
      notificationPreferences: user.notificationPreferences,
      blockedVmnIds: user.blockedVmnIds,
    },
  });
});

router.get('/lookup', requireAuth, userSearchLimiter, async (req: AuthenticatedRequest, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2 || q.length > 32) {
    res.json({ results: [] });
    return;
  }

  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(escaped, 'i');
  const myVmnId = req.auth!.vmnId;

  const users = await User.find({
    vmnId: { $ne: myVmnId },
    isSuspended: false,
    blockedVmnIds: { $ne: myVmnId },
    $or: [{ vmnId: regex }, { username: regex }, { displayName: regex }],
  })
    .limit(20)
    .select('vmnId username displayName profileImage bio availabilityStatus privacyPreferences e2eePublicKey');

  res.json({
    results: users.map((u) => ({
      vmnId: u.vmnId,
      username: u.username,
      displayName: u.displayName,
      profileImage: u.profileImage,
      bio: u.bio,
      availabilityStatus: u.privacyPreferences?.showOnlineStatus ? u.availabilityStatus : 'offline',
      e2eePublicKey: u.e2eePublicKey || '',
    })),
  });
});

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

router.get('/search', requireAuth, userSearchLimiter, async (req: AuthenticatedRequest, res) => {
  const config = await getSystemConfig();
  if (!config.featureFlags?.userSearch) {
    res.status(403).json({ error: 'User search is currently disabled' });
    return;
  }

  const q = String(req.query.q || '').trim().toLowerCase();
  if (q.length < 2 || q.length > 32) {
    res.status(400).json({ error: 'Search query must be between 2 and 32 characters' });
    return;
  }

  const myVmnId = req.auth!.vmnId;
  const rx = new RegExp(`^${escapeRegex(q)}`, 'i');
  const users = await User.find({
    $or: [{ username: rx }, { displayName: rx }],
    isSuspended: false,
    vmnId: { $ne: myVmnId },
    blockedVmnIds: { $ne: myVmnId },
  })
    .select('vmnId username displayName profileImage')
    .limit(20)
    .lean();

  res.json({
    users: users.map((u) => ({
      vmnId: u.vmnId,
      username: u.username,
      displayName: u.displayName,
      profileImage: u.profileImage,
    })),
  });
});

router.get(
  '/by-username/:username',
  requireAuth,
  userSearchLimiter,
  async (req: AuthenticatedRequest, res) => {
    const config = await getSystemConfig();
    if (!config.featureFlags?.userSearch) {
      res.status(403).json({ error: 'User lookup is currently disabled' });
      return;
    }

    const username = String(req.params.username || '').trim().toLowerCase();
    if (username.length < 3 || username.length > 32) {
      res.status(400).json({ error: 'Invalid username' });
      return;
    }

    const myVmnId = req.auth!.vmnId;
    const user = await User.findOne({
      username,
      isSuspended: false,
      blockedVmnIds: { $ne: myVmnId },
    })
      .select('vmnId username displayName profileImage')
      .lean();

    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    res.json({
      user: {
        vmnId: user.vmnId,
        username: user.username,
        displayName: user.displayName,
        profileImage: user.profileImage,
      },
    });
  }
);

router.get('/:vmnId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = await User.findOne({ vmnId: req.params.vmnId, isSuspended: false }).select(
    'vmnId username displayName profileImage bio availabilityStatus privacyPreferences e2eePublicKey'
  );
  if (!user) {
    res.status(404).json({ error: 'VMN user not found' });
    return;
  }
  res.json({
    vmnId: user.vmnId,
    username: user.username,
    displayName: user.displayName,
    profileImage: user.profileImage,
    bio: user.bio,
    availabilityStatus: user.privacyPreferences?.showOnlineStatus ? user.availabilityStatus : 'offline',
    e2eePublicKey: user.e2eePublicKey || '',
  });
});

router.post('/block/:vmnId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const targetVmnId = String(req.params.vmnId);
  if (targetVmnId === req.auth!.vmnId) {
    res.status(400).json({ error: 'Cannot block yourself' });
    return;
  }
  await User.updateOne(
    { _id: req.auth!.sub },
    { $addToSet: { blockedVmnIds: targetVmnId } }
  );
  await logAudit({
    category: 'security',
    action: 'user_blocked',
    actorVmnId: req.auth!.vmnId,
    targetVmnId,
  });
  res.json({ ok: true });
});

router.delete('/block/:vmnId', requireAuth, async (req: AuthenticatedRequest, res) => {
  await User.updateOne(
    { _id: req.auth!.sub },
    { $pull: { blockedVmnIds: req.params.vmnId } }
  );
  res.json({ ok: true });
});

router.post('/report', requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    targetVmnId: z.string().min(4),
    reason: z.string().min(3).max(500),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid abuse report' });
    return;
  }

  await logAudit({
    category: 'abuse',
    action: 'abuse_reported',
    actorVmnId: req.auth!.vmnId,
    targetVmnId: parsed.data.targetVmnId,
    severity: 'warn',
    details: { reason: parsed.data.reason },
  });

  res.status(201).json({ ok: true });
});

export default router;
