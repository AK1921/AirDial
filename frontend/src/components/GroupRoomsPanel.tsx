import React, { useEffect, useRef, useState } from 'react';
import { Copy, Lock, Mic, MicOff, PhoneOff, Plus, Send, Users, Video, VideoOff } from 'lucide-react';
import { apiRequest } from '../services/api';
import {
  decryptGroupText,
  encryptGroupText,
  generateGroupRoomKey,
  importGroupRoomKey,
} from '../services/groupRoomService';
import { getSocket } from '../services/socket';

interface RemotePeerTile {
  socketId: string;
  vmnId: string;
  stream: MediaStream | null;
}

interface GroupChatEntry {
  messageId: string;
  senderVmnId: string;
  text: string;
  ts: number;
}

interface GroupRoomsPanelProps {
  myVmnId: string;
  onToast: (msg: string) => void;
}

const RemoteTileMedia: React.FC<{ stream: MediaStream | null; label: string }> = ({
  stream,
  label,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (videoRef.current && stream) {
      videoRef.current.srcObject = stream;
      void videoRef.current.play().catch(() => undefined);
    }
  }, [stream]);
  return (
    <div
      style={{
        background: '#0f172a',
        borderRadius: 12,
        padding: 8,
        border: '1px solid var(--border)',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
      }}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        style={{ width: '100%', height: 150, objectFit: 'cover', borderRadius: 8, background: '#000' }}
      />
      <div style={{ fontSize: 12, fontWeight: 600 }}>{label}</div>
    </div>
  );
};

export const GroupRoomsPanel: React.FC<GroupRoomsPanelProps> = ({ myVmnId, onToast }) => {
  const [roomIdInput, setRoomIdInput] = useState('');
  const [roomKeyInput, setRoomKeyInput] = useState('');
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const [activeKeyB64, setActiveKeyB64] = useState('');
  const [peers, setPeers] = useState<RemotePeerTile[]>([]);
  const [messages, setMessages] = useState<GroupChatEntry[]>([]);
  const [draft, setDraft] = useState('');
  const [muted, setMuted] = useState(false);
  const [camOn, setCamOn] = useState(true);

  const roomKeyRef = useRef<CryptoKey | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const iceServersRef = useRef<RTCIceServer[]>([{ urls: 'stun:stun.l.google.com:19302' }]);

  const cleanupRoom = () => {
    const socket = getSocket();
    if (activeRoomId && socket) {
      socket.emit('group:leave', { roomId: activeRoomId });
    }
    pcsRef.current.forEach((pc) => pc.close());
    pcsRef.current.clear();
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    roomKeyRef.current = null;
    setActiveRoomId(null);
    setPeers([]);
    setMessages([]);
  };

  useEffect(() => {
    return () => {
      cleanupRoom();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const createPeerConnection = (
    roomId: string,
    remoteSocketId: string,
    remoteVmnId: string,
    initiator: boolean
  ): RTCPeerConnection => {
    const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });
    pcsRef.current.set(remoteSocketId, pc);

    localStreamRef.current?.getTracks().forEach((track) => {
      if (localStreamRef.current) pc.addTrack(track, localStreamRef.current);
    });

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        getSocket()?.emit('group:ice-candidate', {
          roomId,
          toSocketId: remoteSocketId,
          candidate: ev.candidate,
        });
      }
    };

    pc.ontrack = (ev) => {
      const stream = ev.streams[0] || new MediaStream([ev.track]);
      setPeers((prev) =>
        prev.map((p) => (p.socketId === remoteSocketId ? { ...p, stream } : p))
      );
    };

    if (initiator) {
      pc.createOffer()
        .then((offer) => pc.setLocalDescription(offer).then(() => offer))
        .then((offer) => {
          getSocket()?.emit('group:offer', { roomId, toSocketId: remoteSocketId, sdp: offer });
        })
        .catch(() => undefined);
    }

    setPeers((prev) =>
      prev.some((p) => p.socketId === remoteSocketId)
        ? prev
        : [...prev, { socketId: remoteSocketId, vmnId: remoteVmnId, stream: null }]
    );

    return pc;
  };

  useEffect(() => {
    const socket = getSocket();
    if (!socket || !activeRoomId) return;

    const onPeerJoined = (p: { roomId: string; socketId: string; vmnId: string }) => {
      if (p.roomId !== activeRoomId) return;
      createPeerConnection(activeRoomId, p.socketId, p.vmnId, true);
    };

    const onPeerLeft = (p: { roomId: string; socketId: string }) => {
      if (p.roomId !== activeRoomId) return;
      pcsRef.current.get(p.socketId)?.close();
      pcsRef.current.delete(p.socketId);
      setPeers((prev) => prev.filter((x) => x.socketId !== p.socketId));
    };

    const onOffer = async (p: {
      roomId: string;
      fromSocketId: string;
      fromVmnId: string;
      sdp: RTCSessionDescriptionInit;
    }) => {
      if (p.roomId !== activeRoomId) return;
      const pc =
        pcsRef.current.get(p.fromSocketId) ||
        createPeerConnection(activeRoomId, p.fromSocketId, p.fromVmnId, false);
      await pc.setRemoteDescription(new RTCSessionDescription(p.sdp));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      socket.emit('group:answer', { roomId: activeRoomId, toSocketId: p.fromSocketId, sdp: answer });
    };

    const onAnswer = async (p: {
      roomId: string;
      fromSocketId: string;
      sdp: RTCSessionDescriptionInit;
    }) => {
      if (p.roomId !== activeRoomId) return;
      const pc = pcsRef.current.get(p.fromSocketId);
      if (pc) await pc.setRemoteDescription(new RTCSessionDescription(p.sdp));
    };

    const onIce = async (p: {
      roomId: string;
      fromSocketId: string;
      candidate: RTCIceCandidateInit;
    }) => {
      if (p.roomId !== activeRoomId) return;
      const pc = pcsRef.current.get(p.fromSocketId);
      if (pc) await pc.addIceCandidate(new RTCIceCandidate(p.candidate)).catch(() => undefined);
    };

    const onGroupMsg = async (p: {
      roomId: string;
      messageId: string;
      senderVmnId: string;
      iv: string;
      ct: string;
      ts: number;
    }) => {
      if (p.roomId !== activeRoomId || !roomKeyRef.current) return;
      try {
        const text = await decryptGroupText(roomKeyRef.current, p.iv, p.ct);
        setMessages((prev) =>
          prev.some((m) => m.messageId === p.messageId)
            ? prev
            : [...prev, { messageId: p.messageId, senderVmnId: p.senderVmnId, text, ts: p.ts }]
        );
      } catch {
        // Wrong key or tampered frame
      }
    };

    socket.on('group:peer-joined', onPeerJoined);
    socket.on('group:peer-left', onPeerLeft);
    socket.on('group:offer', onOffer);
    socket.on('group:answer', onAnswer);
    socket.on('group:ice-candidate', onIce);
    socket.on('group:message', onGroupMsg);

    return () => {
      socket.off('group:peer-joined', onPeerJoined);
      socket.off('group:peer-left', onPeerLeft);
      socket.off('group:offer', onOffer);
      socket.off('group:answer', onAnswer);
      socket.off('group:ice-candidate', onIce);
      socket.off('group:message', onGroupMsg);
    };
  }, [activeRoomId]);

  const joinOrCreate = async (roomId: string, keyB64: string) => {
    const socket = getSocket();
    if (!socket || !socket.connected) {
      onToast('Socket.IO offline — reconnect before joining a room');
      return;
    }
    try {
      const key = await importGroupRoomKey(keyB64);
      roomKeyRef.current = key;
      setActiveKeyB64(keyB64);

      try {
        const cfg = await apiRequest<{ iceServers: RTCIceServer[] }>('/api/calls/ice-config');
        if (cfg.iceServers?.length) iceServersRef.current = cfg.iceServers;
      } catch {
        // Keep STUN fallback
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      localStreamRef.current = stream;
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
      }

      socket.emit(
        'group:join',
        { roomId },
        (res: { ok: boolean; peers?: Array<{ socketId: string; vmnId: string }>; error?: string }) => {
          if (!res.ok) {
            onToast(res.error || 'Failed to join room');
            cleanupRoom();
            return;
          }
          setActiveRoomId(roomId);
          setPeers(
            (res.peers || []).map((p) => ({
              socketId: p.socketId,
              vmnId: p.vmnId,
              stream: null,
            }))
          );
          onToast(`Joined encrypted room ${roomId}`);
        }
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not join encrypted room');
      cleanupRoom();
    }
  };

  const handleCreateRoom = async () => {
    const roomId = `ROOM-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const { exportedB64 } = await generateGroupRoomKey();
    setRoomIdInput(roomId);
    setRoomKeyInput(exportedB64);
    await joinOrCreate(roomId, exportedB64);
  };

  const handleSendGroupMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRoomId || !roomKeyRef.current || !draft.trim()) return;
    const enc = await encryptGroupText(roomKeyRef.current, draft.trim());
    setDraft('');
    getSocket()?.emit('group:message', {
      roomId: activeRoomId,
      messageId: `GMSG-${crypto.randomUUID()}`,
      iv: enc.iv,
      ct: enc.ct,
      ts: Date.now(),
    });
  };

  if (!activeRoomId) {
    return (
      <div className="vmn-grid-2">
        <div className="vmn-card">
          <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Lock size={17} /> Create Encrypted Group Room
          </h3>
          <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
            End-to-end encrypted multi-peer WebRTC mesh (up to 6 participants). Room key stays on client devices only.
          </p>
          <button type="button" className="vmn-btn vmn-btn-primary" onClick={handleCreateRoom}>
            <Plus size={15} /> Create &amp; Join Room
          </button>
        </div>

        <div className="vmn-card">
          <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Users size={17} /> Join Existing Room
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <input
              className="vmn-input"
              placeholder="Room ID (e.g. ROOM-AB12CD)"
              value={roomIdInput}
              onChange={(e) => setRoomIdInput(e.target.value.trim())}
            />
            <input
              className="vmn-input"
              placeholder="Room AES-256 Key"
              value={roomKeyInput}
              onChange={(e) => setRoomKeyInput(e.target.value.trim())}
            />
            <button
              type="button"
              className="vmn-btn vmn-btn-primary"
              disabled={!roomIdInput || !roomKeyInput}
              onClick={() => joinOrCreate(roomIdInput, roomKeyInput)}
            >
              Join Encrypted Room
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="vmn-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <strong style={{ fontSize: 15 }}>
            <Lock size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} />
            {activeRoomId}
          </strong>
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            {peers.length + 1} participant(s) · E2EE Mesh
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="vmn-btn"
            onClick={() => {
              navigator.clipboard?.writeText(`Room: ${activeRoomId}\nKey: ${activeKeyB64}`);
              onToast('Room ID & Key copied');
            }}
          >
            <Copy size={14} /> Copy Invite
          </button>
          <button
            type="button"
            className={`vmn-btn ${muted ? 'vmn-btn-danger' : ''}`}
            onClick={() => {
              const next = !muted;
              setMuted(next);
              localStreamRef.current?.getAudioTracks().forEach((t) => (t.enabled = !next));
            }}
          >
            {muted ? <MicOff size={15} /> : <Mic size={15} />}
          </button>
          <button
            type="button"
            className={`vmn-btn ${!camOn ? 'vmn-btn-danger' : ''}`}
            onClick={() => {
              const next = !camOn;
              setCamOn(next);
              localStreamRef.current?.getVideoTracks().forEach((t) => (t.enabled = next));
            }}
          >
            {camOn ? <Video size={15} /> : <VideoOff size={15} />}
          </button>
          <button type="button" className="vmn-btn vmn-btn-danger" onClick={cleanupRoom}>
            <PhoneOff size={15} /> Leave
          </button>
        </div>
      </div>

      <div className="vmn-grid-2">
        <div className="vmn-card">
          <h4 style={{ marginTop: 0 }}>Media Mesh</h4>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
            <div style={{ background: '#0f172a', borderRadius: 12, padding: 8, border: '1px solid var(--border)' }}>
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                style={{ width: '100%', height: 150, objectFit: 'cover', borderRadius: 8, background: '#000' }}
              />
              <div style={{ fontSize: 12, fontWeight: 600, marginTop: 6 }}>You ({myVmnId})</div>
            </div>
            {peers.map((p) => (
              <RemoteTileMedia key={p.socketId} stream={p.stream} label={p.vmnId} />
            ))}
          </div>
        </div>

        <div className="vmn-card" style={{ display: 'flex', flexDirection: 'column', height: 340 }}>
          <h4 style={{ marginTop: 0 }}>Encrypted Group Chat</h4>
          <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
            {messages.map((m) => (
              <div key={m.messageId} style={{ fontSize: 13, padding: '6px 10px', borderRadius: 8, background: 'var(--surface-alt)' }}>
                <strong style={{ fontSize: 11, color: 'var(--primary)' }}>{m.senderVmnId}: </strong>
                <span>{m.text}</span>
              </div>
            ))}
          </div>
          <form onSubmit={handleSendGroupMessage} style={{ display: 'flex', gap: 8 }}>
            <input
              className="vmn-input"
              placeholder="Encrypted group message..."
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            <button type="submit" className="vmn-btn vmn-btn-primary">
              <Send size={15} />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};

