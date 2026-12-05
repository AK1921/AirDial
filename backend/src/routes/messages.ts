import { Router } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { Contact } from '../models/Contact';
import { Message } from '../models/Message';
import { User } from '../models/User';
import { getSystemConfig } from '../services/configService';
import { sendPushNotificationToUser } from '../services/notificationService';
import { notifyUser } from '../socket/signaling';
import { getConversationId } from '../utils/vmnId';

const router = Router();

router.get('/conversations', requireAuth, async (req: AuthenticatedRequest, res) => {
  const myVmnId = req.auth!.vmnId;
  const recentMessages = await Message.aggregate([
    {
      $match: {
        $or: [{ senderVmnId: myVmnId }, { recipientVmnId: myVmnId }],
      },
    },
    { $sort: { clientCreatedAt: -1 } },
    {
      $group: {
        _id: '$conversationId',
        lastMessage: { $first: '$$ROOT' },
        unreadCount: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $eq: ['$recipientVmnId', myVmnId] },
                  { $ne: ['$status', 'read'] },
                ],
              },
              1,
              0,
            ],
          },
        },
      },
    },
    { $sort: { 'lastMessage.clientCreatedAt': -1 } },
    { $limit: 50 },
  ]);

  res.json({
    conversations: recentMessages.map((c) => {
      const lm = c.lastMessage;
      const peerVmnId = lm.senderVmnId === myVmnId ? lm.recipientVmnId : lm.senderVmnId;
      return {
        conversationId: c._id,
        peerVmnId,
        unreadCount: c.unreadCount,
        lastMessage: {
          messageId: lm.messageId,
          senderVmnId: lm.senderVmnId,
          recipientVmnId: lm.recipientVmnId,
          messageType: lm.messageType,
          encryptedPayload: lm.encryptedPayload,
          iv: lm.iv,
          status: lm.status,
          transport: lm.transport,
          clientCreatedAt: lm.clientCreatedAt,
        },
      };
    }),
  });
});

router.get('/conversations/:peerVmnId', requireAuth, async (req: AuthenticatedRequest, res) => {
  const conversationId = getConversationId(req.auth!.vmnId, String(req.params.peerVmnId));
  const limit = Math.min(Number(req.query.limit || 100), 200);

  const messages = await Message.find({ conversationId })
    .sort({ clientCreatedAt: 1 })
    .limit(limit);

  res.json({ conversationId, messages });
});

router.post('/send', requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    messageId: z.string().min(4).max(128),
    recipientVmnId: z.string().min(4),
    messageType: z
      .enum(['text', 'e2ee', 'system', 'file-meta', 'attachment', 'sticker'])
      .default('text'),
    encryptedPayload: z.string().min(1).max(65536),
    iv: z.string().max(128).optional(),
    attachment: z
      .object({
        fileName: z.string().max(255),
        mimeType: z.string().max(128),
        sizeBytes: z.number().max(6 * 1024 * 1024),
        dataUrl: z
          .string()
          .max(8_500_000)
          .refine(
            (val) =>
              val.startsWith('data:') &&
              !/^data:(text\/html|image\/svg\+xml|application\/javascript)/i.test(val),
            'Unsafe attachment data URL'
          ),
      })
      .optional(),
    replyTo: z
      .object({
        messageId: z.string(),
        senderVmnId: z.string(),
        preview: z.string().max(200),
      })
      .optional(),
    forwardedFrom: z.string().max(64).optional(),
    transport: z.enum(['internet', 'wifi-direct', 'bluetooth']).default('internet'),
    clientCreatedAt: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid message payload' });
    return;
  }

  const data = parsed.data;
  const senderVmnId = req.auth!.vmnId;

  // Duplicate prevention by messageId
  const existing = await Message.findOne({ messageId: data.messageId });
  if (existing) {
    res.json({ message: existing, deduplicated: true });
    return;
  }

  const recipient = await User.findOne({ vmnId: data.recipientVmnId, isSuspended: false });
  if (!recipient) {
    res.status(404).json({ error: 'Recipient not found' });
    return;
  }

  if (recipient.blockedVmnIds.includes(senderVmnId)) {
    res.status(403).json({ error: 'Message blocked by recipient' });
    return;
  }

  if (recipient.privacyPreferences?.allowMessagesFrom === 'contacts') {
    const isContact = await Contact.exists({
      ownerVmnId: data.recipientVmnId,
      contactVmnId: senderVmnId,
      status: 'accepted',
    });
    if (!isContact) {
      res.status(403).json({ error: 'Recipient only accepts messages from contacts' });
      return;
    }
  }

  // Enforce server-side queue safeguards
  const config = await getSystemConfig();
  const pendingStats = await Message.aggregate([
    {
      $match: {
        recipientVmnId: data.recipientVmnId,
        status: { $in: ['queued', 'sent'] },
      },
    },
    {
      $group: {
        _id: null,
        count: { $sum: 1 },
        totalBytes: { $sum: '$payloadSizeBytes' },
      },
    },
  ]);

  const pendingCount = pendingStats[0]?.count || 0;
  const pendingBytes = pendingStats[0]?.totalBytes || 0;
  const payloadSizeBytes = Buffer.byteLength(data.encryptedPayload, 'utf8');
  const maxBytes = config.storageSafeguards.pendingSizeMb * 1024 * 1024;

  if (
    pendingCount >= config.storageSafeguards.maxPendingMessages ||
    pendingBytes + payloadSizeBytes > maxBytes
  ) {
    res.status(429).json({ error: 'Recipient offline message queue safeguard limit reached' });
    return;
  }

  const retentionMs = config.storageSafeguards.queueRetentionDays * 24 * 60 * 60 * 1000;
  const message = await Message.create({
    messageId: data.messageId,
    conversationId: getConversationId(senderVmnId, data.recipientVmnId),
    senderVmnId,
    recipientVmnId: data.recipientVmnId,
    messageType: data.messageType,
    encryptedPayload: data.encryptedPayload,
    iv: data.iv,
    attachment: data.attachment,
    replyTo: data.replyTo,
    forwardedFrom: data.forwardedFrom,
    payloadSizeBytes,
    status: 'sent',
    transport: data.transport,
    clientCreatedAt: data.clientCreatedAt ? new Date(data.clientCreatedAt) : new Date(),
    expiresAt: new Date(Date.now() + retentionMs),
  });

  // Deliver in real time if recipient is connected via Socket.IO
  notifyUser(data.recipientVmnId, 'message:receive', { message });

  // Trigger push notification if recipient allows previews
  const previewBody =
    recipient.privacyPreferences.showMessagePreviewInNotifications && data.messageType === 'text'
      ? data.encryptedPayload.slice(0, 80)
      : 'New encrypted message';

  sendPushNotificationToUser(recipient, {
    kind: 'new_message',
    title: `Message from ${senderVmnId}`,
    body: previewBody,
    data: {
      messageId: message.messageId,
      senderVmnId,
      conversationId: message.conversationId,
    },
  }).catch(() => undefined);

  res.status(201).json({ message });
});

router.post('/ack', requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    messageIds: z.array(z.string()).min(1).max(200),
    status: z.enum(['delivered', 'read']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid ack request' });
    return;
  }

  const now = new Date();
  const update =
    parsed.data.status === 'read'
      ? { status: 'read', readAt: now, deliveredAt: now }
      : { status: 'delivered', deliveredAt: now };

  const result = await Message.updateMany(
    {
      messageId: { $in: parsed.data.messageIds },
      recipientVmnId: req.auth!.vmnId,
    },
    { $set: update }
  );

  res.json({ ok: true, modified: result.modifiedCount });
});

export default router;
