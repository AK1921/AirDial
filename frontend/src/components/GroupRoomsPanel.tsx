import React, { useEffect, useRef, useState } from 'react';
import {
  Copy,
  Link2,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  Plus,
  Send,
  ShieldCheck,
  Users,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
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
  initialRoomId?: string;
  initialRoomKey?: string;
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
        position: 'relative',
        background: '#111827',
        borderRadius: 16,
        overflow: 'hidden',
        border: '1px solid rgba(255,255,255,0.1)',
        aspectRatio: '16 / 9',
        minHeight: 180,
      }}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        style={{ width: '100%', height: '100%', objectFit: 'cover', background: '#030712' }}
      />
      <div
        style={{
          position: 'absolute',
          left: 10,
          bottom: 10,
          padding: '4px 10px',
          borderRadius: 999,
          background: 'rgba(15, 23, 42, 0.78)',
          color: '#f8fafc',
          fontSize: 12,
          fontWeight: 600,
          backdropFilter: 'blur(6px)',
        }}
      >
        {label}
      </div>
    </div>
  );
};

export const GroupRoomsPanel: React.FC<GroupRoomsPanelProps> = ({
  myVmnId,
  onToast,
  initialRoomId,
  initialRoomKey,
}) => {
  const [roomIdInput, setRoomIdInput] = useState(initialRoomId || '');
  const [roomKeyInput, setRoomKeyInput] = useState(initialRoomKey || '');
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const [activeKeyB64, setActiveKeyB64] = useState('');
  const [peers, setPeers] = useState<RemotePeerTile[]>([]);
  const [messages, setMessages] = useState<GroupChatEntry[]>([]);
  const [draft, setDraft] = useState('');
  const [muted, setMuted] = useState(false);
  const [camOn, setCamOn] = useState(true);
  const [screenSharing, setScreenSharing] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [unreadChat, setUnreadChat] = useState(0);

  const roomKeyRef = useRef<CryptoKey | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const cameraTrackRef = useRef<MediaStreamTrack | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const iceServersRef = useRef<RTCIceServer[]>([{ urls: 'stun:stun.l.google.com:19302' }]);

  useEffect(() => {
    if (initialRoomId) setRoomIdInput(initialRoomId);
    if (initialRoomKey) setRoomKeyInput(initialRoomKey);
  }, [initialRoomId, initialRoomKey]);

  const stopScreenShare = () => {
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    const camTrack = cameraTrackRef.current;
    if (camTrack && localStreamRef.current) {
      pcsRef.current.forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) void sender.replaceTrack(camTrack);
      });
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
      }
    }
    setScreenSharing(false);
  };

  const cleanupRoom = () => {
    const socket = getSocket();
    if (activeRoomId && socket) {
      socket.emit('group:leave', { roomId: activeRoomId });
    }
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    cameraTrackRef.current = null;
    pcsRef.current.forEach((pc) => pc.close());
    pcsRef.current.clear();
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    roomKeyRef.current = null;
    setActiveRoomId(null);
    setPeers([]);
    setMessages([]);
    setScreenSharing(false);
    setChatOpen(false);
    setUnreadChat(0);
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
      cameraTrackRef.current = stream.getVideoTracks()[0] || null;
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

  const handleToggleScreenShare = async () => {
    if (screenSharing) {
      stopScreenShare();
      onToast('Stopped screen sharing');
      return;
    }
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) return;
      screenStreamRef.current = displayStream;
      pcsRef.current.forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) void sender.replaceTrack(screenTrack);
      });
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = displayStream;
      }
      screenTrack.onended = () => {
        stopScreenShare();
      };
      setScreenSharing(true);
      onToast('Screen sharing started');
    } catch {
      onToast('Screen sharing cancelled or unavailable');
    }
  };

  const buildInviteUrl = () => {
    if (!activeRoomId || !activeKeyB64) return '';
    return `${window.location.origin}/?room=${encodeURIComponent(activeRoomId)}#key=${encodeURIComponent(activeKeyB64)}`;
  };

  const handleCopyInviteLink = () => {
    const url = buildInviteUrl();
    navigator.clipboard?.writeText(url || `Room: ${activeRoomId}\nKey: ${activeKeyB64}`);
    onToast('Meet invite link copied! Share it to let anyone join in 1 click.');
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
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div
          className="vmn-card"
          style={{
            background: 'linear-gradient(135deg, rgba(14, 165, 233, 0.12), rgba(99, 102, 241, 0.12))',
            border: '1px solid rgba(56, 189, 248, 0.25)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div>
            <h2 style={{ margin: '0 0 4px', fontSize: 19, display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShieldCheck size={20} color="#38bdf8" /> Encrypted Group Meet Rooms
            </h2>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
              Start an instant E2EE video meeting, copy a 1-click invite link, share your screen, and discuss in live encrypted chat.
            </p>
          </div>
          <button type="button" className="vmn-btn vmn-btn-primary" onClick={handleCreateRoom}>
            <Plus size={16} /> New Instant Meeting
          </button>
        </div>

        <div className="vmn-grid-2">
          <div className="vmn-card">
            <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Lock size={17} /> Host a Private Room
            </h3>
            <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              Generates a fresh Room ID and client-only AES-256-GCM key. Up to 6 participants over direct WebRTC mesh.
            </p>
            <button type="button" className="vmn-btn vmn-btn-primary" onClick={handleCreateRoom}>
              <Plus size={15} /> Create &amp; Join Room
            </button>
          </div>

          <div className="vmn-card">
            <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Users size={17} /> Join via Room ID or Invite Link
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
                Join Meeting Now
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        background: '#0b1120',
        borderRadius: 20,
        padding: 14,
        border: '1px solid rgba(255,255,255,0.08)',
        color: '#f8fafc',
      }}
    >
      {/* Google Meet style top bar */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
          padding: '4px 6px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '5px 12px',
              borderRadius: 999,
              background: 'rgba(16, 185, 129, 0.16)',
              color: '#34d399',
              fontSize: 12,
              fontWeight: 700,
            }}
          >
            <Lock size={13} /> {activeRoomId}
          </span>
          <span style={{ fontSize: 12, color: '#94a3b8' }}>
            {peers.length + 1} in call · AES-256-GCM E2EE
          </span>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="vmn-btn"
            style={{ background: 'rgba(56, 189, 248, 0.16)', color: '#7dd3fc', borderColor: 'rgba(56, 189, 248, 0.35)' }}
            onClick={handleCopyInviteLink}
          >
            <Link2 size={14} /> Copy Meet Link
          </button>
          <button
            type="button"
            className="vmn-btn"
            style={{ background: 'rgba(255,255,255,0.08)', color: '#e2e8f0', borderColor: 'rgba(255,255,255,0.15)' }}
            onClick={() => {
              navigator.clipboard?.writeText(`Room: ${activeRoomId}\nKey: ${activeKeyB64}`);
              onToast('Room ID & Key copied');
            }}
          >
            <Copy size={14} /> Copy ID &amp; Key
          </button>
        </div>
      </div>

      {/* Main Stage: Video Grid + Collapsible Discuss Drawer */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: chatOpen ? 'minmax(0, 1fr) 310px' : '1fr',
          gap: 12,
          alignItems: 'stretch',
        }}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
            gap: 12,
          }}
        >
          <div
            style={{
              position: 'relative',
              background: '#111827',
              borderRadius: 16,
              overflow: 'hidden',
              border: screenSharing ? '2px solid #38bdf8' : '1px solid rgba(255,255,255,0.1)',
              aspectRatio: '16 / 9',
              minHeight: 180,
            }}
          >
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              style={{ width: '100%', height: '100%', objectFit: 'cover', background: '#030712' }}
            />
            <div
              style={{
                position: 'absolute',
                left: 10,
                bottom: 10,
                padding: '4px 10px',
                borderRadius: 999,
                background: 'rgba(15, 23, 42, 0.78)',
                color: '#f8fafc',
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              You ({myVmnId}) {screenSharing ? '· Presenting' : ''} {muted ? '· Muted' : ''}
            </div>
          </div>

          {peers.map((p) => (
            <RemoteTileMedia key={p.socketId} stream={p.stream} label={p.vmnId} />
          ))}
        </div>

        {chatOpen && (
          <div
            style={{
              background: '#111827',
              borderRadius: 16,
              border: '1px solid rgba(255,255,255,0.1)',
              padding: 12,
              display: 'flex',
              flexDirection: 'column',
              height: 360,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <strong style={{ fontSize: 14 }}>In-Call Discussion (E2EE)</strong>
              <button
                type="button"
                className="vmn-btn"
                style={{ padding: '4px 8px', background: 'transparent', color: '#94a3b8', border: 'none' }}
                onClick={() => setChatOpen(false)}
              >
                <X size={15} />
              </button>
            </div>
            <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
              {messages.length === 0 ? (
                <div style={{ fontSize: 12, color: '#64748b', textAlign: 'center', marginTop: 28 }}>
                  Messages here are encrypted with the room key.
                </div>
              ) : (
                messages.map((m) => (
                  <div
                    key={m.messageId}
                    style={{
                      fontSize: 13,
                      padding: '8px 10px',
                      borderRadius: 10,
                      background: 'rgba(255,255,255,0.06)',
                    }}
                  >
                    <strong style={{ fontSize: 11, color: '#38bdf8' }}>{m.senderVmnId}: </strong>
                    <span>{m.text}</span>
                  </div>
                ))
              )}
            </div>
            <form onSubmit={handleSendGroupMessage} style={{ display: 'flex', gap: 6 }}>
              <input
                className="vmn-input"
                placeholder="Send message to everyone..."
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
              <button type="submit" className="vmn-btn vmn-btn-primary">
                <Send size={15} />
              </button>
            </form>
          </div>
        )}
      </div>

      {/* Google Meet style bottom control dock */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          gap: 10,
          flexWrap: 'wrap',
          paddingTop: 4,
        }}
      >
        <button
          type="button"
          className={`vmn-btn ${muted ? 'vmn-btn-danger' : ''}`}
          style={{ borderRadius: 999, padding: '10px 16px' }}
          onClick={() => {
            const next = !muted;
            setMuted(next);
            localStreamRef.current?.getAudioTracks().forEach((t) => (t.enabled = !next));
          }}
          title={muted ? 'Unmute Mic' : 'Mute Mic'}
        >
          {muted ? <MicOff size={17} /> : <Mic size={17} />}
        </button>
        <button
          type="button"
          className={`vmn-btn ${!camOn ? 'vmn-btn-danger' : ''}`}
          style={{ borderRadius: 999, padding: '10px 16px' }}
          onClick={() => {
            const next = !camOn;
            setCamOn(next);
            localStreamRef.current?.getVideoTracks().forEach((t) => (t.enabled = next));
          }}
          title={camOn ? 'Turn Off Camera' : 'Turn On Camera'}
        >
          {camOn ? <Video size={17} /> : <VideoOff size={17} />}
        </button>
        <button
          type="button"
          className={`vmn-btn ${screenSharing ? 'vmn-btn-primary' : ''}`}
          style={{ borderRadius: 999, padding: '10px 16px' }}
          onClick={handleToggleScreenShare}
          title={screenSharing ? 'Stop Presenting' : 'Present Screen'}
        >
          <MonitorUp size={17} /> {screenSharing ? 'Presenting' : 'Share'}
        </button>
        <button
          type="button"
          className={`vmn-btn ${chatOpen ? 'vmn-btn-primary' : ''}`}
          style={{ borderRadius: 999, padding: '10px 16px', position: 'relative' }}
          onClick={() => {
            setChatOpen((prev) => !prev);
            setUnreadChat(0);
          }}
          title="Toggle In-Call Chat"
        >
          <MessageSquare size={17} /> Discuss
          {!chatOpen && unreadChat > 0 && (
            <span
              style={{
                marginLeft: 6,
                padding: '1px 6px',
                borderRadius: 999,
                background: '#ef4444',
                color: '#fff',
                fontSize: 11,
                fontWeight: 700,
              }}
            >
              {unreadChat}
            </span>
          )}
        </button>
        <button
          type="button"
          className="vmn-btn vmn-btn-danger"
          style={{ borderRadius: 999, padding: '10px 20px' }}
          onClick={cleanupRoom}
        >
          <PhoneOff size={17} /> Leave
        </button>
      </div>
    </div>
  );
};

