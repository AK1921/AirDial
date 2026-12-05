import { Router } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { Contact } from '../models/Contact';
import { User } from '../models/User';
import { sendPushNotificationToUser } from '../services/notificationService';
import { notifyUser } from '../socket/signaling';

const router = Router();

router.get('/', requireAuth, async (req: AuthenticatedRequest, res) => {
  const myVmnId = req.auth!.vmnId;
  const contacts = await Contact.find({ ownerVmnId: myVmnId }).sort({ isFavourite: -1, updatedAt: -1 });

  const peerVmnIds = contacts.map((c) => c.contactVmnId);
  const peers = await User.find({ vmnId: { $in: peerVmnIds } }).select(
    'vmnId username displayName profileImage bio availabilityStatus privacyPreferences e2eePublicKey'
  );
  const peerMap = new Map(peers.map((p) => [p.vmnId, p]));

  res.json({
    contacts: contacts.map((c) => {
      const peer = peerMap.get(c.contactVmnId);
      return {
        id: c._id,
        contactVmnId: c.contactVmnId,
        status: c.status,
        requesterVmnId: c.requesterVmnId,
        nickname: c.nickname,
        isFavourite: c.isFavourite,
        isMuted: c.isMuted,
        groupName: c.groupName,
        peer: peer
          ? {
              vmnId: peer.vmnId,
              username: peer.username,
              displayName: peer.displayName,
              profileImage: peer.profileImage,
              bio: peer.bio,
              availabilityStatus: peer.privacyPreferences?.showOnlineStatus
                ? peer.availabilityStatus
                : 'offline',
              e2eePublicKey: peer.e2eePublicKey || '',
            }
          : null,
      };
    }),
  });
});

router.post('/request', requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    target: z.string().min(2).max(128), // VMN ID or username
    groupName: z.string().max(40).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid contact request' });
    return;
  }

  const trimmed = parsed.data.target.trim();
  const targetUser = await User.findOne({
    $or: [{ vmnId: trimmed.toUpperCase() }, { username: trimmed.toLowerCase() }],
    isSuspended: false,
  });

  if (!targetUser) {
    res.status(404).json({ error: 'Target VMN user not found' });
    return;
  }

  const myVmnId = req.auth!.vmnId;
  if (targetUser.vmnId === myVmnId) {
    res.status(400).json({ error: 'Cannot add yourself as a contact' });
    return;
  }

  if (targetUser.blockedVmnIds.includes(myVmnId)) {
    res.status(403).json({ error: 'Unable to send contact request' });
    return;
  }

  const pendingCount = await Contact.countDocuments({
    ownerVmnId: myVmnId,
    requesterVmnId: myVmnId,
    status: 'pending',
  });
  if (pendingCount >= 50) {
    res.status(429).json({ error: 'Pending outgoing contact request limit reached' });
    return;
  }

  await Contact.findOneAndUpdate(
    { ownerVmnId: myVmnId, contactVmnId: targetUser.vmnId },
    {
      $set: {
        requesterVmnId: myVmnId,
        status: 'pending',
        ...(parsed.data.groupName ? { groupName: parsed.data.groupName } : {}),
      },
    },
    { upsert: true }
  );

  await Contact.findOneAndUpdate(
    { ownerVmnId: targetUser.vmnId, contactVmnId: myVmnId },
    {
      $set: {
        requesterVmnId: myVmnId,
        status: 'pending',
      },
    },
    { upsert: true }
  );

  const sender = await User.findOne({ vmnId: myVmnId }).select('username displayName').lean();

  notifyUser(targetUser.vmnId, 'contact:request', {
    fromVmnId: myVmnId,
    fromUsername: sender?.username || '',
    fromDisplayName: sender?.displayName || myVmnId,
  });

  sendPushNotificationToUser(targetUser, {
    kind: 'new_message',
    title: 'New Contact Invitation',
    body: `${sender?.displayName || myVmnId} sent you a contact invitation`,
    data: { senderVmnId: myVmnId },
  }).catch(() => undefined);

  res.status(201).json({ ok: true, contactVmnId: targetUser.vmnId });
});

router.post('/:contactVmnId/respond', requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({ action: z.enum(['accept', 'reject']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid action' });
    return;
  }

  const myVmnId = req.auth!.vmnId;
  const peerVmnId = String(req.params.contactVmnId);
  const newStatus = parsed.data.action === 'accept' ? 'accepted' : 'rejected';

  const mine = await Contact.findOne({ ownerVmnId: myVmnId, contactVmnId: peerVmnId });
  if (!mine || mine.requesterVmnId === myVmnId) {
    res.status(400).json({ error: 'No incoming contact request to respond to' });
    return;
  }

  await Promise.all([
    Contact.updateOne({ ownerVmnId: myVmnId, contactVmnId: peerVmnId }, { $set: { status: newStatus } }),
    Contact.updateOne({ ownerVmnId: peerVmnId, contactVmnId: myVmnId }, { $set: { status: newStatus } }),
  ]);

  if (newStatus === 'accepted') {
    notifyUser(peerVmnId, 'contact:accepted', {
      byVmnId: myVmnId,
    });
  }

  res.json({ ok: true, status: newStatus });
});

router.patch('/:contactVmnId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    nickname: z.string().max(64).optional(),
    isFavourite: z.boolean().optional(),
    isMuted: z.boolean().optional(),
    groupName: z.string().max(40).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid contact update' });
    return;
  }

  const updated = await Contact.findOneAndUpdate(
    { ownerVmnId: req.auth!.vmnId, contactVmnId: req.params.contactVmnId },
    { $set: parsed.data },
    { new: true }
  );

  if (!updated) {
    res.status(404).json({ error: 'Contact not found' });
    return;
  }
  res.json({ contact: updated });
});

router.delete('/:contactVmnId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const myVmnId = req.auth!.vmnId;
  const peerVmnId = String(req.params.contactVmnId);
  await Promise.all([
    Contact.deleteOne({ ownerVmnId: myVmnId, contactVmnId: peerVmnId }),
    Contact.deleteOne({ ownerVmnId: peerVmnId, contactVmnId: myVmnId }),
  ]);
  res.json({ ok: true });
});

export default router;

