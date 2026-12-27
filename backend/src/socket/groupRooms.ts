import { Server, Socket } from 'socket.io';

interface RoomPeer {
  socketId: string;
  vmnId: string;
}

const MAX_ROOM_PEERS = 6;
const rooms = new Map<string, Map<string, RoomPeer>>();

export function registerGroupRoomHandlers(io: Server, socket: Socket, vmnId: string) {
  const joinedRooms = new Set<string>();

  const leaveRoom = (roomId: string) => {
    const clean = String(roomId || '').trim();
    if (!clean) return;
    socket.leave(`room:${clean}`);
    joinedRooms.delete(clean);
    const members = rooms.get(clean);
    if (members) {
      members.delete(socket.id);
      socket.to(`room:${clean}`).emit('group:peer-left', {
        roomId: clean,
        socketId: socket.id,
        vmnId,
      });
      if (members.size === 0) {
        rooms.delete(clean);
      }
    }
  };

  socket.on(
    'group:join',
    (
      data: { roomId: string },
      ack?: (res: { ok: boolean; peers?: RoomPeer[]; error?: string }) => void
    ) => {
      const roomId = String(data?.roomId || '').trim();
      if (!/^[a-zA-Z0-9_-]{4,48}$/.test(roomId)) {
        ack?.({ ok: false, error: 'Invalid room ID' });
        return;
      }

      let members = rooms.get(roomId);
      if (!members) {
        members = new Map();
        rooms.set(roomId, members);
      }
      if (members.size >= MAX_ROOM_PEERS && !members.has(socket.id)) {
        ack?.({ ok: false, error: `Room limit (${MAX_ROOM_PEERS} peers) reached` });
        return;
      }

      const existingPeers = Array.from(members.values()).filter((p) => p.socketId !== socket.id);
      members.set(socket.id, { socketId: socket.id, vmnId });
      joinedRooms.add(roomId);
      socket.join(`room:${roomId}`);

      socket.to(`room:${roomId}`).emit('group:peer-joined', {
        roomId,
        socketId: socket.id,
        vmnId,
      });

      ack?.({ ok: true, peers: existingPeers });
    }
  );

  socket.on('group:leave', (data: { roomId: string }) => {
    leaveRoom(data?.roomId);
  });

  const isBothInRoom = (roomId: string, toSocketId: string) => {
    const members = rooms.get(roomId);
    return Boolean(members && members.has(socket.id) && members.has(toSocketId));
  };

  socket.on('group:offer', (data: { roomId: string; toSocketId: string; sdp: unknown }) => {
    if (!isBothInRoom(data?.roomId, data?.toSocketId)) return;
    io.to(data.toSocketId).emit('group:offer', {
      roomId: data.roomId,
      fromSocketId: socket.id,
      fromVmnId: vmnId,
      sdp: data.sdp,
    });
  });

  socket.on('group:answer', (data: { roomId: string; toSocketId: string; sdp: unknown }) => {
    if (!isBothInRoom(data?.roomId, data?.toSocketId)) return;
    io.to(data.toSocketId).emit('group:answer', {
      roomId: data.roomId,
      fromSocketId: socket.id,
      fromVmnId: vmnId,
      sdp: data.sdp,
    });
  });

  socket.on(
    'group:ice-candidate',
    (data: { roomId: string; toSocketId: string; candidate: unknown }) => {
      if (!isBothInRoom(data?.roomId, data?.toSocketId)) return;
      io.to(data.toSocketId).emit('group:ice-candidate', {
        roomId: data.roomId,
        fromSocketId: socket.id,
        candidate: data.candidate,
      });
    }
  );

  // Encrypted group chat relay (ciphertext only)
  socket.on(
    'group:message',
    (data: { roomId: string; messageId: string; iv: string; ct: string; ts: number }) => {
      const members = rooms.get(data?.roomId);
      if (!members || !members.has(socket.id)) return;
      io.to(`room:${data.roomId}`).emit('group:message', {
        roomId: data.roomId,
        messageId: data.messageId,
        senderVmnId: vmnId,
        iv: data.iv,
        ct: data.ct,
        ts: data.ts,
      });
    }
  );

  // Encrypted live transcript segment relay (ciphertext only)
  socket.on(
    'group:transcript',
    (data: { roomId: string; segmentId: string; iv: string; ct: string; timestampMs: number; ts: number }) => {
      const members = rooms.get(data?.roomId);
      if (!members || !members.has(socket.id)) return;
      io.to(`room:${data.roomId}`).emit('group:transcript', {
        roomId: data.roomId,
        segmentId: data.segmentId,
        senderVmnId: vmnId,
        iv: data.iv,
        ct: data.ct,
        timestampMs: data.timestampMs,
        ts: data.ts,
      });
    }
  );

  socket.on('disconnect', () => {
    for (const roomId of Array.from(joinedRooms)) {
      leaveRoom(roomId);
    }
  });
}

