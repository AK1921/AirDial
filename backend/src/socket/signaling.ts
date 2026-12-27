import { Server as HttpServer } from 'http';
import { Server, Socket } from 'socket.io';
import { v4 as uuidv4 } from 'uuid';
import { env, isCorsOriginAllowed } from '../config/env';
import { CallRecord, CallType } from '../models/CallRecord';
import { Contact } from '../models/Contact';
import { Message } from '../models/Message';
import { Session } from '../models/Session';
import { User } from '../models/User';
import { logAudit } from '../services/auditService';
import { getSystemConfig } from '../services/configService';
import { sendPushNotificationToUser } from '../services/notificationService';
import { checkAndReserveOutgoingCall, recordConnectedCallUsage } from '../services/usageService';
import { verifyAccessToken } from '../utils/crypto';
import { getConversationId } from '../utils/vmnId';
import { registerGroupRoomHandlers } from './groupRooms';

interface AuthedSocket extends Socket {
  data: {
    userId: string;
    vmnId: string;
    deviceId: string;
    sessionId: string;
  };
}

// vmnId -> Set<socketId>
const onlineUsers = new Map<string, Set<string>>();
// callId -> active ring or max-duration timer
const callTimers = new Map<string, NodeJS.Timeout>();

let ioInstance: Server | null = null;

export function getActiveSocketStats(): { connectedSockets: number; onlineUsers: number } {
  return {
    connectedSockets: ioInstance ? ioInstance.sockets.sockets.size : 0,
    onlineUsers: onlineUsers.size,
  };
}

function clearCallTimer(callId: string) {
  const t = callTimers.get(callId);
  if (t) {
    clearTimeout(t);
    callTimers.delete(callId);
  }
}

function emitToUser(vmnId: string, event: string, payload: unknown) {
  if (!ioInstance) return;
  ioInstance.to(`user:${vmnId}`).emit(event, payload);
}

export function notifyUser(vmnId: string, event: string, payload: unknown) {
  emitToUser(vmnId, event, payload);
}

export function initSignaling(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (isCorsOriginAllowed(origin)) {
          callback(null, true);
        } else {
          callback(new Error(`Socket.IO CORS blocked origin: ${origin}`));
        }
      },
      credentials: true,
    },
    pingTimeout: 20000,
    pingInterval: 10000,
    maxHttpBufferSize: 10 * 1024 * 1024,
  });
  ioInstance = io;

  io.use(async (socket, next) => {
    try {
      const token =
        (socket.handshake.auth?.token as string | undefined) ||
        socket.handshake.headers.authorization?.replace('Bearer ', '');
      if (!token) {
        return next(new Error('Authentication required'));
      }
      const payload = verifyAccessToken(token);
      const session = await Session.findOne({
        _id: payload.sessionId,
        userId: payload.sub,
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      });
      if (!session) {
        return next(new Error('Session expired or revoked'));
      }
      const user = await User.findById(payload.sub).select('isSuspended vmnId');
      if (!user || user.isSuspended) {
        return next(new Error('Account unavailable'));
      }

      socket.data = {
        userId: payload.sub,
        vmnId: payload.vmnId,
        deviceId: payload.deviceId,
        sessionId: payload.sessionId,
      };
      next();
    } catch {
      next(new Error('Invalid token'));
    }
  });

  io.on('connection', async (rawSocket) => {
    const socket = rawSocket as AuthedSocket;
    const { vmnId } = socket.data;

    socket.join(`user:${vmnId}`);
    if (!onlineUsers.has(vmnId)) {
      onlineUsers.set(vmnId, new Set());
    }
    onlineUsers.get(vmnId)!.add(socket.id);

    // Non-blocking presence & pending message sync so socket.on listeners attach immediately
    void (async () => {
      try {
        const [u, pendingMessages] = await Promise.all([
          User.findOneAndUpdate(
            { vmnId },
            { $set: { availabilityStatus: 'online' } },
            { new: false }
          ).select('privacyPreferences.showOnlineStatus'),
          Message.find({
            recipientVmnId: vmnId,
            status: { $in: ['queued', 'sent'] },
          })
            .sort({ clientCreatedAt: 1 })
            .limit(100),
        ]);
        if (u?.privacyPreferences?.showOnlineStatus !== false) {
          io.emit('presence:update', { vmnId, status: 'online' });
        }
        if (pendingMessages.length > 0) {
          socket.emit('message:sync', { messages: pendingMessages });
        }
      } catch {
        // Non-fatal on socket connect
      }
    })();

    socket.on('presence:list', (vmnIds: string[], ack?: (res: Record<string, boolean>) => void) => {
      if (!Array.isArray(vmnIds) || typeof ack !== 'function') return;
      const result: Record<string, boolean> = {};
      for (const id of vmnIds.slice(0, 100)) {
        result[id] = (onlineUsers.get(id)?.size ?? 0) > 0;
      }
      ack(result);
    });

    // =========================================================================
    // CALL SIGNALING
    // =========================================================================
    socket.on(
      'call:initiate',
      async (
        data: { calleeVmnId: string; type: CallType },
        ack?: (res: { ok: boolean; callId?: string; error?: string; maxDurationSeconds?: number }) => void
      ) => {
        try {
          const calleeVmnId = String(data?.calleeVmnId || '').trim();
          const callType: CallType = data?.type === 'video' ? 'video' : 'audio';

          if (!calleeVmnId || calleeVmnId === vmnId) {
            ack?.({ ok: false, error: 'Invalid recipient VMN ID' });
            return;
          }

          const [caller, callee] = await Promise.all([
            User.findOne({ vmnId }),
            User.findOne({ vmnId: calleeVmnId, isSuspended: false }),
          ]);

          if (!caller || !callee) {
            ack?.({ ok: false, error: 'Recipient not found' });
            return;
          }

          if (callee.blockedVmnIds.includes(vmnId) || caller.blockedVmnIds.includes(calleeVmnId)) {
            ack?.({ ok: false, error: 'Call cannot be placed due to block settings' });
            return;
          }

          if (callee.privacyPreferences.allowCallsFrom === 'contacts') {
            const isContact = await Contact.exists({
              ownerVmnId: calleeVmnId,
              contactVmnId: vmnId,
              status: 'accepted',
            });
            if (!isContact) {
              ack?.({ ok: false, error: 'Recipient only accepts calls from contacts' });
              return;
            }
          }

          const allowance = await checkAndReserveOutgoingCall(vmnId, calleeVmnId, callType);
          if (!allowance.allowed) {
            ack?.({ ok: false, error: allowance.reason || 'Call limit reached' });
            return;
          }

          const callId = `CALL-${uuidv4()}`;
          await CallRecord.create({
            callId,
            callerVmnId: vmnId,
            calleeVmnId,
            type: callType,
            state: 'ringing',
            transport: 'internet-webrtc',
            initiatedAt: new Date(),
          });

          const incomingPayload = {
            callId,
            type: callType,
            caller: {
              vmnId: caller.vmnId,
              username: caller.username,
              displayName: caller.displayName,
              profileImage: caller.profileImage,
            },
            maxDurationSeconds: allowance.maxCallDurationSeconds,
          };

          emitToUser(calleeVmnId, 'call:incoming', incomingPayload);

          // Send push notification for background/Android wake-up
          sendPushNotificationToUser(callee, {
            kind: 'incoming_call',
            title: `Incoming ${callType} call`,
            body: `${caller.displayName} (${caller.vmnId})`,
            data: {
              callId,
              callType,
              callerVmnId: caller.vmnId,
              callerName: caller.displayName,
            },
          }).catch(() => undefined);

          // 45s ring timeout -> missed call
          const ringTimer = setTimeout(async () => {
            const rec = await CallRecord.findOne({ callId });
            if (rec && (rec.state === 'ringing' || rec.state === 'initiating')) {
              rec.state = 'missed';
              rec.endedAt = new Date();
              await rec.save();
              emitToUser(vmnId, 'call:ended', { callId, state: 'missed', reason: 'No answer' });
              emitToUser(calleeVmnId, 'call:ended', { callId, state: 'missed', reason: 'Missed call' });
            }
            callTimers.delete(callId);
          }, 45_000);
          callTimers.set(callId, ringTimer);

          ack?.({
            ok: true,
            callId,
            maxDurationSeconds: allowance.maxCallDurationSeconds,
          });
        } catch (err) {
          ack?.({ ok: false, error: (err as Error).message });
        }
      }
    );

    socket.on('call:accept', async (data: { callId: string }) => {
      const call = await CallRecord.findOne({ callId: data?.callId });
      if (!call || call.calleeVmnId !== vmnId) return;
      if (call.state !== 'ringing' && call.state !== 'initiating') return;

      clearCallTimer(call.callId);
      call.state = 'connecting';
      await call.save();

      emitToUser(call.callerVmnId, 'call:accepted', {
        callId: call.callId,
        calleeVmnId: vmnId,
        acceptedByDeviceId: socket.data.deviceId,
      });
      // Notify OTHER devices of callee to dismiss ring UI (exclude the accepting socket)
      socket.to(`user:${call.calleeVmnId}`).emit('call:accepted-elsewhere', {
        callId: call.callId,
        acceptedByDeviceId: socket.data.deviceId,
      });
    });

    socket.on('call:reject', async (data: { callId: string; reason?: string }) => {
      const call = await CallRecord.findOne({ callId: data?.callId });
      if (!call || (call.calleeVmnId !== vmnId && call.callerVmnId !== vmnId)) return;
      if (['ended', 'rejected', 'missed', 'failed'].includes(call.state)) return;

      clearCallTimer(call.callId);
      call.state = call.calleeVmnId === vmnId ? 'rejected' : 'ended';
      call.endedAt = new Date();
      call.endedByVmnId = vmnId;
      call.failureReason = data?.reason;
      await call.save();

      emitToUser(call.callerVmnId, 'call:ended', {
        callId: call.callId,
        state: call.state,
        reason: data?.reason || 'Call rejected',
      });
      emitToUser(call.calleeVmnId, 'call:ended', {
        callId: call.callId,
        state: call.state,
        reason: data?.reason || 'Call rejected',
      });
    });

    socket.on(
      'call:media-verified',
      async (data: { callId: string; iceType?: 'direct' | 'turn' | 'unknown' }) => {
        const call = await CallRecord.findOne({ callId: data?.callId });
        if (!call) return;
        if (call.callerVmnId !== vmnId && call.calleeVmnId !== vmnId) return;

        if (!call.connectedAt) {
          call.state = 'connected';
          call.mediaVerifiedAt = new Date();
          call.connectedAt = new Date();
          if (data.iceType) call.iceType = data.iceType;
          await call.save();

          // Enforce server-side max per-call duration (30m audio, 15m video)
          const config = await getSystemConfig();
          const maxMinutes =
            call.type === 'video' ? config.limits.videoCallMaxMinutes : config.limits.audioCallMaxMinutes;
          clearCallTimer(call.callId);
          const maxTimer = setTimeout(async () => {
            await finalizeCall(call.callId, 'system', 'Maximum call duration reached');
          }, maxMinutes * 60 * 1000);
          callTimers.set(call.callId, maxTimer);

          emitToUser(call.callerVmnId, 'call:connected', {
            callId: call.callId,
            connectedAt: call.connectedAt.toISOString(),
          });
          emitToUser(call.calleeVmnId, 'call:connected', {
            callId: call.callId,
            connectedAt: call.connectedAt.toISOString(),
          });
        }
      }
    );

    socket.on('call:reconnecting', async (data: { callId: string }) => {
      const call = await CallRecord.findOne({ callId: data?.callId });
      if (!call || (call.callerVmnId !== vmnId && call.calleeVmnId !== vmnId)) return;
      if (call.state === 'connected') {
        call.state = 'reconnecting';
        await call.save();
        const peer = call.callerVmnId === vmnId ? call.calleeVmnId : call.callerVmnId;
        emitToUser(peer, 'call:reconnecting', { callId: call.callId });
      }
    });

    socket.on('call:hold', async (data: { callId: string; isHeld: boolean }) => {
      const call = await CallRecord.findOne({ callId: data?.callId });
      if (!call || (call.callerVmnId !== vmnId && call.calleeVmnId !== vmnId)) return;
      if (call.state !== 'connected' && call.state !== 'reconnecting') return;
      const peer = call.callerVmnId === vmnId ? call.calleeVmnId : call.callerVmnId;
      emitToUser(peer, 'call:hold-state', {
        callId: call.callId,
        isHeld: Boolean(data?.isHeld),
        byVmnId: vmnId,
      });
    });

    socket.on('call:end', async (data: { callId: string; reason?: string }) => {
      await finalizeCall(data?.callId, vmnId, data?.reason);
    });

    // Isolated Task A branch: route unanswered outgoing call to self-hosted OpenRing AI Voicemail
    socket.on(
      'call:voicemail:start',
      async (
        data: { callId: string },
        ack?: (res: { ok: boolean; error?: string }) => void
      ) => {
        try {
          const callId = String(data?.callId || '').trim();
          if (!callId) {
            ack?.({ ok: false, error: 'callId required' });
            return;
          }
          const config = await getSystemConfig();
          if (!config.featureFlags?.enableAiVoicemail && !env.enableAiVoicemail) {
            ack?.({ ok: false, error: 'AI Voicemail is disabled' });
            return;
          }
          const call = await CallRecord.findOne({ callId });
          if (!call || call.callerVmnId !== vmnId) {
            ack?.({ ok: false, error: 'Outgoing call not found' });
            return;
          }
          if (call.state !== 'ringing' && call.state !== 'initiating') {
            ack?.({ ok: false, error: `Call is already ${call.state}` });
            return;
          }
          clearCallTimer(callId);
          call.state = 'missed';
          call.failureReason = 'Routed to AI Voicemail';
          call.endedAt = new Date();
          call.endedByVmnId = 'system';
          await call.save();

          emitToUser(call.calleeVmnId, 'call:ended', {
            callId,
            state: 'missed',
            reason: 'Routed to AI Voicemail',
          });
          ack?.({ ok: true });
        } catch {
          ack?.({ ok: false, error: 'Failed to transition call to AI Voicemail' });
        }
      }
    );

    // WebRTC SDP & ICE relay (signaling only, verified against CallRecord participants)
    const isCallParticipant = async (callId: string, peerVmnId: string) => {
      if (!callId || !peerVmnId) return false;
      return Boolean(
        await CallRecord.exists({
          callId,
          $or: [
            { callerVmnId: vmnId, calleeVmnId: peerVmnId },
            { callerVmnId: peerVmnId, calleeVmnId: vmnId },
          ],
        })
      );
    };

    socket.on('webrtc:offer', async (data: { callId: string; toVmnId: string; sdp: unknown }) => {
      if (!(await isCallParticipant(data?.callId, data?.toVmnId))) return;
      emitToUser(data.toVmnId, 'webrtc:offer', {
        callId: data.callId,
        fromVmnId: vmnId,
        sdp: data.sdp,
      });
    });

    socket.on('webrtc:answer', async (data: { callId: string; toVmnId: string; sdp: unknown }) => {
      if (!(await isCallParticipant(data?.callId, data?.toVmnId))) return;
      emitToUser(data.toVmnId, 'webrtc:answer', {
        callId: data.callId,
        fromVmnId: vmnId,
        sdp: data.sdp,
      });
    });

    socket.on('webrtc:ice-candidate', async (data: { callId: string; toVmnId: string; candidate: unknown }) => {
      if (!(await isCallParticipant(data?.callId, data?.toVmnId))) return;
      emitToUser(data.toVmnId, 'webrtc:ice-candidate', {
        callId: data.callId,
        fromVmnId: vmnId,
        candidate: data.candidate,
      });
    });

    socket.on(
      'recording:consent-notify',
      (data: { callId: string; toVmnId: string; isRecording: boolean; mediaType: 'audio' | 'video' }) => {
        emitToUser(data.toVmnId, 'recording:consent-notify', {
          callId: data.callId,
          fromVmnId: vmnId,
          isRecording: data.isRecording,
          mediaType: data.mediaType,
        });
      }
    );

    socket.on(
      'transcription:consent-notify',
      (data: { callId: string; toVmnId: string; active: boolean }) => {
        if (!data?.toVmnId) return;
        emitToUser(data.toVmnId, 'transcription:consent-notify', {
          callId: data.callId,
          fromVmnId: vmnId,
          active: Boolean(data.active),
        });
      }
    );

    // =========================================================================
    // REAL-TIME MESSAGING
    // =========================================================================
    socket.on(
      'message:send',
      async (
        data: {
          messageId: string;
          recipientVmnId: string;
          messageType?: 'text' | 'e2ee' | 'system' | 'file-meta' | 'attachment' | 'sticker';
          encryptedPayload: string;
          iv?: string;
          attachment?: { fileName: string; mimeType: string; sizeBytes: number; dataUrl: string };
          replyTo?: { messageId: string; senderVmnId: string; preview: string };
          forwardedFrom?: string;
          clientCreatedAt?: string;
        },
        ack?: (res: { ok: boolean; status?: string; error?: string }) => void
      ) => {
        try {
          const existing = await Message.findOne({ messageId: data.messageId });
          if (existing) {
            ack?.({ ok: true, status: existing.status });
            return;
          }

          const recipient = await User.findOne({ vmnId: data.recipientVmnId, isSuspended: false });
          if (!recipient || recipient.blockedVmnIds.includes(vmnId)) {
            ack?.({ ok: false, error: 'Cannot deliver message' });
            return;
          }

          if (recipient.privacyPreferences?.allowMessagesFrom === 'contacts') {
            const isContact = await Contact.exists({
              ownerVmnId: data.recipientVmnId,
              contactVmnId: vmnId,
              status: 'accepted',
            });
            if (!isContact) {
              ack?.({ ok: false, error: 'Recipient only accepts messages from contacts' });
              return;
            }
          }

          const config = await getSystemConfig();
          const retentionMs = config.storageSafeguards.queueRetentionDays * 24 * 60 * 60 * 1000;
          const payloadSizeBytes =
            Buffer.byteLength(data.encryptedPayload, 'utf8') +
            (data.attachment?.sizeBytes || 0);

          const msg = await Message.create({
            messageId: data.messageId,
            conversationId: getConversationId(vmnId, data.recipientVmnId),
            senderVmnId: vmnId,
            recipientVmnId: data.recipientVmnId,
            messageType: data.messageType || 'text',
            encryptedPayload: data.encryptedPayload,
            iv: data.iv,
            attachment: data.attachment,
            replyTo: data.replyTo,
            forwardedFrom: data.forwardedFrom,
            payloadSizeBytes,
            status: 'sent',
            transport: 'internet',
            clientCreatedAt: data.clientCreatedAt ? new Date(data.clientCreatedAt) : new Date(),
            expiresAt: new Date(Date.now() + retentionMs),
          });

          emitToUser(data.recipientVmnId, 'message:receive', { message: msg });
          ack?.({ ok: true, status: 'sent' });

          if ((onlineUsers.get(data.recipientVmnId)?.size ?? 0) === 0) {
            const preview =
              recipient.privacyPreferences.showMessagePreviewInNotifications &&
              msg.messageType === 'text'
                ? msg.encryptedPayload.slice(0, 80)
                : 'New encrypted message';
            sendPushNotificationToUser(recipient, {
              kind: 'new_message',
              title: `Message from ${vmnId}`,
              body: preview,
              data: {
                messageId: msg.messageId,
                senderVmnId: vmnId,
                conversationId: msg.conversationId,
              },
            }).catch(() => undefined);
          }
        } catch (err) {
          ack?.({ ok: false, error: (err as Error).message });
        }
      }
    );

    socket.on(
      'message:ack',
      async (data: { messageIds: string[]; status: 'delivered' | 'read'; peerVmnId: string }) => {
        if (!Array.isArray(data?.messageIds) || data.messageIds.length === 0) return;
        const now = new Date();
        const update =
          data.status === 'read'
            ? { status: 'read', readAt: now, deliveredAt: now }
            : { status: 'delivered', deliveredAt: now };

        await Message.updateMany(
          { messageId: { $in: data.messageIds }, recipientVmnId: vmnId },
          { $set: update }
        );

        emitToUser(data.peerVmnId, 'message:status', {
          messageIds: data.messageIds,
          status: data.status,
          byVmnId: vmnId,
        });
      }
    );

    socket.on('chat:typing', (data: { toVmnId: string; isTyping: boolean }) => {
      if (!data?.toVmnId) return;
      emitToUser(data.toVmnId, 'chat:typing', {
        fromVmnId: vmnId,
        isTyping: Boolean(data.isTyping),
      });
    });

    socket.on(
      'message:react',
      async (data: { messageId: string; emoji: string; peerVmnId: string }) => {
        const emoji = String(data?.emoji || '').trim();
        if (!data?.messageId || !emoji || emoji.length > 8) return;
        const msg = await Message.findOne({
          messageId: data.messageId,
          $or: [{ senderVmnId: vmnId }, { recipientVmnId: vmnId }],
        });
        if (!msg) return;
        const current = msg.reactions || [];
        const existsIdx = current.findIndex((r) => r.byVmnId === vmnId && r.emoji === emoji);
        if (existsIdx >= 0) {
          current.splice(existsIdx, 1);
        } else {
          current.push({ emoji, byVmnId: vmnId });
        }
        msg.reactions = current;
        await msg.save();

        const payload = { messageId: msg.messageId, reactions: msg.reactions };
        emitToUser(vmnId, 'message:reaction', payload);
        if (data.peerVmnId) emitToUser(data.peerVmnId, 'message:reaction', payload);
      }
    );

    socket.on(
      'message:edit',
      async (data: { messageId: string; newText: string; peerVmnId: string }) => {
        const cleanText = String(data?.newText || '').trim();
        if (!data?.messageId || !cleanText || cleanText.length > 20000) return;
        const msg = await Message.findOne({
          messageId: data.messageId,
          senderVmnId: vmnId,
          deletedForEveryone: { $ne: true },
        });
        if (!msg) return;
        msg.encryptedPayload = cleanText;
        msg.editedAt = new Date();
        msg.payloadSizeBytes = Buffer.byteLength(cleanText, 'utf8');
        await msg.save();

        const payload = {
          messageId: msg.messageId,
          encryptedPayload: msg.encryptedPayload,
          editedAt: msg.editedAt.toISOString(),
        };
        emitToUser(vmnId, 'message:edited', payload);
        if (data.peerVmnId) emitToUser(data.peerVmnId, 'message:edited', payload);
      }
    );

    socket.on(
      'message:delete',
      async (data: { messageId: string; peerVmnId: string }) => {
        if (!data?.messageId) return;
        const msg = await Message.findOne({
          messageId: data.messageId,
          senderVmnId: vmnId,
        });
        if (!msg) return;
        msg.deletedForEveryone = true;
        msg.encryptedPayload = '[Message deleted]';
        msg.attachment = undefined;
        await msg.save();

        const payload = {
          messageId: msg.messageId,
          deletedForEveryone: true,
          encryptedPayload: msg.encryptedPayload,
        };
        emitToUser(vmnId, 'message:deleted', payload);
        if (data.peerVmnId) emitToUser(data.peerVmnId, 'message:deleted', payload);
      }
    );

    socket.on(
      'message:pin',
      async (data: { messageId: string; pinned: boolean; peerVmnId: string }) => {
        if (!data?.messageId) return;
        const msg = await Message.findOne({
          messageId: data.messageId,
          $or: [{ senderVmnId: vmnId }, { recipientVmnId: vmnId }],
        });
        if (!msg) return;
        msg.pinned = Boolean(data.pinned);
        await msg.save();

        const payload = { messageId: msg.messageId, pinned: msg.pinned };
        emitToUser(vmnId, 'message:pinned', payload);
        if (data.peerVmnId) emitToUser(data.peerVmnId, 'message:pinned', payload);
      }
    );

    // Isolated multi-peer encrypted group rooms
    registerGroupRoomHandlers(io, socket, vmnId);

    socket.on('disconnect', async () => {
      const set = onlineUsers.get(vmnId);
      if (set) {
        set.delete(socket.id);
        if (set.size === 0) {
          onlineUsers.delete(vmnId);
          await User.updateOne({ vmnId }, { $set: { availabilityStatus: 'offline' } });
          io.emit('presence:update', { vmnId, status: 'offline' });
          // Clean up any stale ringing calls initiated by this disconnected user
          const staleCalls = await CallRecord.find({
            callerVmnId: vmnId,
            state: 'ringing',
          }).select('callId');
          for (const sc of staleCalls) {
            await finalizeCall(sc.callId, vmnId, 'Caller disconnected');
          }
        }
      }
    });
  });

  return io;
}

async function finalizeCall(callId: string, endedByVmnId: string, reason?: string) {
  if (!callId) return;
  const call = await CallRecord.findOne({ callId });
  if (!call || ['ended', 'rejected', 'missed', 'failed'].includes(call.state)) return;

  clearCallTimer(callId);
  const now = new Date();
  const wasConnected = Boolean(call.connectedAt && call.mediaVerifiedAt);
  const durationSeconds = wasConnected
    ? Math.max(0, Math.floor((now.getTime() - call.connectedAt!.getTime()) / 1000))
    : 0;

  const billedSeconds = await recordConnectedCallUsage(
    call.callerVmnId,
    call.calleeVmnId,
    durationSeconds,
    wasConnected
  );

  call.state = wasConnected ? 'ended' : call.state === 'ringing' ? 'missed' : 'ended';
  call.endedAt = now;
  call.endedByVmnId = endedByVmnId;
  call.durationSeconds = durationSeconds;
  call.billedSeconds = billedSeconds;
  if (reason) call.failureReason = reason;
  await call.save();

  await logAudit({
    category: 'call',
    action: 'call_finalized',
    actorVmnId: endedByVmnId,
    details: { callId, state: call.state, durationSeconds, billedSeconds },
  });

  const payload = {
    callId,
    state: call.state,
    durationSeconds,
    billedSeconds,
    reason: reason || 'Call ended',
  };
  emitToUser(call.callerVmnId, 'call:ended', payload);
  emitToUser(call.calleeVmnId, 'call:ended', payload);
}

