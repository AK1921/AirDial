import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { userSearchLimiter } from '../middleware/rateLimit';
import { Invite } from '../models/Invite';
import { User } from '../models/User';
import { getSystemConfig } from '../services/configService';
import { hashToken } from '../utils/crypto';

const router = Router();

router.post('/', requireAuth, async (req: AuthenticatedRequest, res) => {
  const config = await getSystemConfig();
  if (!config.featureFlags?.qrInvite) {
    res.status(403).json({ error: 'QR & invite links are currently disabled' });
    return;
  }

  const schema = z.object({
    singleUse: z.boolean().optional().default(false),
    expiresInDays: z.number().min(1).max(30).optional().default(7),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid invite options' });
    return;
  }

  const rawToken = uuidv4().replace(/-/g, '');
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + parsed.data.expiresInDays * 24 * 60 * 60 * 1000);

  await Invite.create({
    tokenHash,
    creatorVmnId: req.auth!.vmnId,
    singleUse: parsed.data.singleUse,
    expiresAt,
  });

  res.status(201).json({
    token: rawToken,
    singleUse: parsed.data.singleUse,
    expiresAt: expiresAt.toISOString(),
  });
});

router.get('/:token', userSearchLimiter, async (req, res) => {
  const config = await getSystemConfig();
  if (!config.featureFlags?.qrInvite) {
    res.status(403).json({ error: 'QR & invite links are currently disabled' });
    return;
  }

  const rawToken = String(req.params.token || '').trim();
  if (rawToken.length < 16) {
    res.status(400).json({ error: 'Invalid invite token' });
    return;
  }

  const tokenHash = hashToken(rawToken);
  const invite = await Invite.findOne({
    tokenHash,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
  });

  if (!invite) {
    res.status(404).json({ error: 'Invite link expired or revoked' });
    return;
  }

  if (invite.singleUse && invite.usedCount >= 1) {
    res.status(410).json({ error: 'Invite link has already been used' });
    return;
  }

  const creator = await User.findOne({ vmnId: invite.creatorVmnId, isSuspended: false })
    .select('vmnId username displayName profileImage')
    .lean();

  if (!creator) {
    res.status(404).json({ error: 'Invite creator unavailable' });
    return;
  }

  if (invite.singleUse) {
    await Invite.updateOne({ _id: invite._id }, { $inc: { usedCount: 1 } });
  }

  res.json({
    profile: {
      vmnId: creator.vmnId,
      username: creator.username,
      displayName: creator.displayName,
      profileImage: creator.profileImage,
    },
    expiresAt: invite.expiresAt,
  });
});

router.delete('/:token', requireAuth, async (req: AuthenticatedRequest, res) => {
  const tokenHash = hashToken(String(req.params.token || '').trim());
  const updated = await Invite.findOneAndUpdate(
    { tokenHash, creatorVmnId: req.auth!.vmnId, revokedAt: null },
    { $set: { revokedAt: new Date() } },
    { new: true }
  );
  if (!updated) {
    res.status(404).json({ error: 'Invite not found' });
    return;
  }
  res.json({ ok: true });
});

export default router;

