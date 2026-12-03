import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { authRateLimiter } from '../middleware/rateLimit';
import { Session } from '../models/Session';
import { User } from '../models/User';
import { logAudit } from '../services/auditService';
import {
  generateRecoveryCode,
  hashPassword,
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyPassword,
  verifyRefreshToken,
} from '../utils/crypto';
import { generateVmnId } from '../utils/vmnId';

const router = Router();

const registerSchema = z.object({
  username: z
    .string()
    .min(3)
    .max(32)
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Username may only contain letters, numbers, _, ., -'),
  displayName: z.string().min(1).max(64),
  password: z.string().min(8).max(128),
  email: z.string().email().optional().or(z.literal('')),
  phoneNumber: z.string().max(24).optional().or(z.literal('')),
  deviceId: z.string().min(4).max(128).optional(),
  deviceName: z.string().min(1).max(80).optional(),
  platform: z.enum(['web', 'android']).optional(),
});

const loginSchema = z.object({
  identifier: z.string().min(2).max(128), // username, email, or VMN ID
  password: z.string().min(1).max(128),
  deviceId: z.string().min(4).max(128).optional(),
  deviceName: z.string().min(1).max(80).optional(),
  platform: z.enum(['web', 'android']).optional(),
});

function sanitizeUser(user: InstanceType<typeof User>) {
  return {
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
  };
}

async function createSessionTokens(
  user: InstanceType<typeof User>,
  deviceId: string,
  deviceName: string,
  platform: 'web' | 'android',
  ipAddress?: string,
  userAgent?: string
) {
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const placeholderHash = hashToken(uuidv4());

  const session = await Session.findOneAndUpdate(
    { userId: user._id, deviceId },
    {
      $set: {
        vmnId: user.vmnId,
        deviceName,
        platform,
        refreshTokenHash: placeholderHash,
        ipAddress,
        userAgent,
        lastActiveAt: new Date(),
        expiresAt,
        revokedAt: null,
      },
    },
    { upsert: true, new: true }
  );

  const jti = uuidv4();
  const refreshToken = signRefreshToken({
    sub: String(user._id),
    vmnId: user.vmnId,
    deviceId,
    sessionId: String(session._id),
    jti,
  });

  session.refreshTokenHash = hashToken(refreshToken);
  await session.save();

  const accessToken = signAccessToken({
    sub: String(user._id),
    vmnId: user.vmnId,
    role: user.role,
    deviceId,
    sessionId: String(session._id),
  });

  return { accessToken, refreshToken, session };
}

router.post('/register', authRateLimiter, async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid registration input', details: parsed.error.flatten() });
    return;
  }

  const { username, displayName, password, email, phoneNumber } = parsed.data;
  const normalizedUsername = username.toLowerCase();

  const existing = await User.findOne({
    $or: [
      { username: normalizedUsername },
      ...(email ? [{ email: email.toLowerCase() }] : []),
    ],
  });
  if (existing) {
    res.status(409).json({ error: 'Username or email is already registered' });
    return;
  }

  let vmnId = generateVmnId();
  while (await User.exists({ vmnId })) {
    vmnId = generateVmnId();
  }

  const passwordHash = await hashPassword(password);
  const recoveryCode = generateRecoveryCode();
  const recoveryCodeHash = await hashPassword(recoveryCode);

  // First registered user can optionally be promoted only via CLI/seed or if explicitly 0 users exist
  const userCount = await User.countDocuments();
  const role = userCount === 0 ? 'admin' : 'user';

  const user = await User.create({
    vmnId,
    username: normalizedUsername,
    displayName,
    passwordHash,
    recoveryCodeHash,
    role,
    ...(email ? { email: email.toLowerCase() } : {}),
    ...(phoneNumber ? { phoneNumber } : {}),
  });

  const deviceId = parsed.data.deviceId || `web-${uuidv4()}`;
  const deviceName = parsed.data.deviceName || 'Web Browser';
  const platform = parsed.data.platform || 'web';

  const { accessToken, refreshToken } = await createSessionTokens(
    user,
    deviceId,
    deviceName,
    platform,
    req.ip,
    req.headers['user-agent']
  );

  await logAudit({
    category: 'auth',
    action: 'user_registered',
    actorVmnId: user.vmnId,
    deviceId,
    ipAddress: req.ip,
    details: { role },
  });

  res.status(201).json({
    user: sanitizeUser(user),
    accessToken,
    refreshToken,
    deviceId,
    recoveryCode,
  });
});

router.post('/login', authRateLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid login credentials format' });
    return;
  }

  const { identifier, password } = parsed.data;
  const trimmed = identifier.trim();

  const user = await User.findOne({
    $or: [
      { username: trimmed.toLowerCase() },
      { email: trimmed.toLowerCase() },
      { vmnId: trimmed.toUpperCase() },
    ],
  }).select('+passwordHash');

  if (!user || !(await verifyPassword(user.passwordHash, password))) {
    await logAudit({
      category: 'auth',
      action: 'login_failed',
      ipAddress: req.ip,
      severity: 'warn',
      details: { identifier: trimmed },
    });
    res.status(401).json({ error: 'Invalid credentials' });
    return;
  }

  if (user.isSuspended) {
    res.status(403).json({ error: 'Account is suspended' });
    return;
  }

  const deviceId = parsed.data.deviceId || `web-${uuidv4()}`;
  const deviceName = parsed.data.deviceName || 'Web Browser';
  const platform = parsed.data.platform || 'web';

  const { accessToken, refreshToken } = await createSessionTokens(
    user,
    deviceId,
    deviceName,
    platform,
    req.ip,
    req.headers['user-agent']
  );

  await logAudit({
    category: 'auth',
    action: 'user_logged_in',
    actorVmnId: user.vmnId,
    deviceId,
    ipAddress: req.ip,
  });

  res.json({
    user: sanitizeUser(user),
    accessToken,
    refreshToken,
    deviceId,
  });
});

router.post('/refresh', authRateLimiter, async (req, res) => {
  const token = req.body?.refreshToken;
  if (typeof token !== 'string' || !token) {
    res.status(400).json({ error: 'Refresh token is required' });
    return;
  }

  try {
    const payload = verifyRefreshToken(token);
    const session = await Session.findOne({
      _id: payload.sessionId,
      userId: payload.sub,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    }).select('+refreshTokenHash');

    if (!session || session.refreshTokenHash !== hashToken(token)) {
      await logAudit({
        category: 'security',
        action: 'refresh_token_reuse_detected',
        actorVmnId: payload.vmnId,
        deviceId: payload.deviceId,
        severity: 'critical',
        ipAddress: req.ip,
      });
      if (session) {
        session.revokedAt = new Date();
        await session.save();
      }
      res.status(401).json({ error: 'Invalid or reused refresh token' });
      return;
    }

    const user = await User.findById(payload.sub);
    if (!user || user.isSuspended) {
      res.status(403).json({ error: 'Account unavailable' });
      return;
    }

    const newRefreshToken = signRefreshToken({
      sub: String(user._id),
      vmnId: user.vmnId,
      deviceId: session.deviceId,
      sessionId: String(session._id),
      jti: uuidv4(),
    });
    session.refreshTokenHash = hashToken(newRefreshToken);
    session.lastActiveAt = new Date();
    session.expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await session.save();

    const accessToken = signAccessToken({
      sub: String(user._id),
      vmnId: user.vmnId,
      role: user.role,
      deviceId: session.deviceId,
      sessionId: String(session._id),
    });

    res.json({ accessToken, refreshToken: newRefreshToken });
  } catch {
    res.status(401).json({ error: 'Invalid or expired refresh token' });
  }
});

router.post('/logout', requireAuth, async (req: AuthenticatedRequest, res) => {
  await Session.updateOne(
    { _id: req.auth!.sessionId },
    { $set: { revokedAt: new Date() } }
  );
  await logAudit({
    category: 'session',
    action: 'user_logged_out',
    actorVmnId: req.auth!.vmnId,
    deviceId: req.auth!.deviceId,
    ipAddress: req.ip,
  });
  res.json({ ok: true });
});

router.post('/recover', authRateLimiter, async (req, res) => {
  const schema = z.object({
    identifier: z.string().min(2),
    recoveryCode: z.string().min(8),
    newPassword: z.string().min(8).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid recovery request' });
    return;
  }

  const trimmed = parsed.data.identifier.trim();
  const user = await User.findOne({
    $or: [{ username: trimmed.toLowerCase() }, { vmnId: trimmed.toUpperCase() }],
  }).select('+recoveryCodeHash');

  if (
    !user ||
    !user.recoveryCodeHash ||
    !(await verifyPassword(user.recoveryCodeHash, parsed.data.recoveryCode.trim().toUpperCase()))
  ) {
    res.status(401).json({ error: 'Invalid identifier or recovery code' });
    return;
  }

  user.passwordHash = await hashPassword(parsed.data.newPassword);
  const newRecoveryCode = generateRecoveryCode();
  user.recoveryCodeHash = await hashPassword(newRecoveryCode);
  await user.save();

  // Revoke all existing sessions on account recovery
  await Session.updateMany({ userId: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });

  await logAudit({
    category: 'security',
    action: 'account_recovered',
    actorVmnId: user.vmnId,
    ipAddress: req.ip,
    severity: 'warn',
  });

  res.json({ ok: true, recoveryCode: newRecoveryCode });
});

router.post('/change-password', requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid password change input' });
    return;
  }

  const user = await User.findById(req.auth!.sub).select('+passwordHash');
  if (!user || !(await verifyPassword(user.passwordHash, parsed.data.currentPassword))) {
    res.status(401).json({ error: 'Current password is incorrect' });
    return;
  }

  user.passwordHash = await hashPassword(parsed.data.newPassword);
  await user.save();

  await logAudit({
    category: 'security',
    action: 'password_changed',
    actorVmnId: user.vmnId,
    deviceId: req.auth!.deviceId,
    ipAddress: req.ip,
  });

  res.json({ ok: true });
});

router.get('/sessions', requireAuth, async (req: AuthenticatedRequest, res) => {
  const sessions = await Session.find({
    userId: req.auth!.sub,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
  }).sort({ lastActiveAt: -1 });

  res.json({
    sessions: sessions.map((s) => ({
      id: s._id,
      deviceId: s.deviceId,
      deviceName: s.deviceName,
      platform: s.platform,
      hasWebPush: Boolean(s.webPushSubscription?.endpoint),
      hasFcm: Boolean(s.fcmToken),
      lastActiveAt: s.lastActiveAt,
      createdAt: s.createdAt,
      isCurrent: s.deviceId === req.auth!.deviceId,
    })),
  });
});

router.delete('/sessions/:deviceId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const deviceId = String(req.params.deviceId);
  const result = await Session.updateOne(
    { userId: req.auth!.sub, deviceId, revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );

  await logAudit({
    category: 'session',
    action: 'device_revoked',
    actorVmnId: req.auth!.vmnId,
    deviceId,
    ipAddress: req.ip,
  });

  res.json({ ok: true, revoked: result.modifiedCount > 0 });
});

router.post('/push-subscription', requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    webPushSubscription: z
      .object({
        endpoint: z.string().url(),
        keys: z.object({ p256dh: z.string(), auth: z.string() }),
      })
      .optional(),
    fcmToken: z.string().max(512).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid push subscription payload' });
    return;
  }

  const update: Record<string, unknown> = { lastActiveAt: new Date() };
  if (parsed.data.webPushSubscription) {
    update.webPushSubscription = parsed.data.webPushSubscription;
  }
  if (parsed.data.fcmToken !== undefined) {
    update.fcmToken = parsed.data.fcmToken;
  }

  await Session.updateOne({ _id: req.auth!.sessionId }, { $set: update });
  res.json({ ok: true });
});

export default router;
