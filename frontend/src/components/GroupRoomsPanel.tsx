import React, { useEffect, useRef, useState } from 'react';
import {
  Captions,
  Copy,
  FileText,
  Link2,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  Plus,
  Send,
  Share2,
  ShieldCheck,
  Sparkles,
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
import { saveMeetingArtifactLocal } from '../services/offlineDb';
import { getSocket } from '../services/socket';
import {
  formatTimestampMs,
  generateLocalExtractiveSummary,
  isLiveSpeechRecognitionSupported,
  LocalCallTranscriber,
  TranscriptSegment,
} from '../services/transcriptionService';
import { CallRecordItem } from '../types/vmn';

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
  autoJoin?: boolean;
  onAutoJoinHandled?: () => void;
  contacts?: Array<{ contactVmnId: string; displayName: string }>;
  onSendInAppInvite?: (targetVmnId: string, inviteText: string) => void;
  onMeetingEnded?: (call: CallRecordItem) => void;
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
  autoJoin = false,
  onAutoJoinHandled,
  contacts = [],
  onSendInAppInvite,
  onMeetingEnded,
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
  const [drawerTab, setDrawerTab] = useState<'chat' | 'notes'>('chat');
  const [unreadChat, setUnreadChat] = useState(0);
  const [shareOpen, setShareOpen] = useState(false);
  const [inAppTarget, setInAppTarget] = useState('');
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [joiningRoom, setJoiningRoom] = useState(false);
  const [joinWithMic, setJoinWithMic] = useState(true);
  const [joinWithCam, setJoinWithCam] = useState(true);
  const [captionsOn, setCaptionsOn] = useState(false);
  const [transcriptSegments, setTranscriptSegments] = useState<TranscriptSegment[]>([]);
  const [meetingNotes, setMeetingNotes] = useState('');
  const [meetingSummary, setMeetingSummary] = useState('');
  const [latestCaption, setLatestCaption] = useState<{ speaker: string; text: string } | null>(null);

  const roomKeyRef = useRef<CryptoKey | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const cameraTrackRef = useRef<MediaStreamTrack | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const iceServersRef = useRef<RTCIceServer[]>([{ urls: 'stun:stun.l.google.com:19302' }]);
  const transcriberRef = useRef<LocalCallTranscriber | null>(null);
  const meetingStartRef = useRef<number>(0);
  const captionTimerRef = useRef<number | null>(null);
  const transcriptRef = useRef<TranscriptSegment[]>([]);
  const notesRef = useRef<string>('');
  const summaryRef = useRef<string>('');
  const chatOpenRef = useRef(chatOpen);
  const drawerTabRef = useRef(drawerTab);
  useEffect(() => {
    chatOpenRef.current = chatOpen;
  }, [chatOpen]);
  useEffect(() => {
    drawerTabRef.current = drawerTab;
  }, [drawerTab]);
  useEffect(() => {
    transcriptRef.current = transcriptSegments;
  }, [transcriptSegments]);
  useEffect(() => {
    notesRef.current = meetingNotes;
  }, [meetingNotes]);
  useEffect(() => {
    summaryRef.current = meetingSummary;
  }, [meetingSummary]);

  useEffect(() => {
    if (initialRoomId) setRoomIdInput(initialRoomId);
    if (initialRoomKey) setRoomKeyInput(initialRoomKey);
    if (autoJoin && initialRoomId && initialRoomKey && !activeRoomId) {
      onAutoJoinHandled?.();
      void joinOrCreate(initialRoomId, initialRoomKey);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRoomId, initialRoomKey, autoJoin]);

  useEffect(() => {
    if (!activeRoomId || !localVideoRef.current) return;
    const stream = screenSharing ? screenStreamRef.current : localStreamRef.current;
    if (stream) {
      localVideoRef.current.srcObject = stream;
      void localVideoRef.current.play().catch(() => undefined);
    }
  }, [activeRoomId, screenSharing]);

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

  const showCaptionBanner = (speaker: string, text: string) => {
    setLatestCaption({ speaker, text });
    if (captionTimerRef.current) window.clearTimeout(captionTimerRef.current);
    captionTimerRef.current = window.setTimeout(() => {
      setLatestCaption(null);
    }, 6000);
  };

  const cleanupRoom = () => {
    transcriberRef.current?.stop();
    transcriberRef.current = null;
    if (captionTimerRef.current) {
      window.clearTimeout(captionTimerRef.current);
      captionTimerRef.current = null;
    }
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
    setJoiningRoom(false);
    setPeers([]);
    setMessages([]);
    setScreenSharing(false);
    setChatOpen(false);
    setDrawerTab('chat');
    setUnreadChat(0);
    setCaptionsOn(false);
    setTranscriptSegments([]);
    setMeetingNotes('');
    setMeetingSummary('');
    setLatestCaption(null);
    meetingStartRef.current = 0;
  };

  const handleLeaveAndSave = async () => {
    const endedRoomId = activeRoomId;
    const startedMs = meetingStartRef.current || Date.now();
    const endedMs = Date.now();
    const durationSeconds = Math.max(0, Math.round((endedMs - startedMs) / 1000));
    const finalSegments = [...transcriptRef.current];
    const finalNotes = notesRef.current.trim();
    const finalSummary =
      summaryRef.current.trim() ||
      (finalSegments.length > 0 ? generateLocalExtractiveSummary(finalSegments) : '');

    if (endedRoomId && (finalSegments.length > 0 || finalNotes.length > 0 || durationSeconds >= 2)) {
      const callId = `ROOM-${endedRoomId}-${startedMs}`;
      const initiatedAt = new Date(startedMs).toISOString();
      const endedAt = new Date(endedMs).toISOString();

      try {
        await saveMeetingArtifactLocal({
          callId,
          notes: finalNotes,
          summary: finalSummary,
          transcriptSegments: finalSegments,
          updatedAt: endedAt,
        });
        await apiRequest('/api/calls/room-sync', {
          method: 'POST',
          body: JSON.stringify({
            callId,
            roomId: endedRoomId,
            durationSeconds,
            initiatedAt,
            endedAt,
          }),
        }).catch(() => undefined);
        await apiRequest(`/api/calls/${encodeURIComponent(callId)}/notes`, {
          method: 'PUT',
          body: JSON.stringify({
            notes: finalNotes,
            summary: finalSummary,
            transcriptSegments: finalSegments,
          }),
        }).catch(() => undefined);

        onMeetingEnded?.({
          callId,
          callerVmnId: myVmnId,
          calleeVmnId: endedRoomId,
          type: 'video',
          state: 'ended',
          transport: 'internet-webrtc',
          initiatedAt,
          endedAt,
          durationSeconds,
          iceType: 'direct',
        });
        onToast('Meeting ended — notes & transcript saved');
      } catch {
        onToast('Left room (could not save meeting notes)');
      }
    }

    cleanupRoom();
  };

  const handleToggleCaptions = () => {
    if (captionsOn) {
      transcriberRef.current?.stop();
      transcriberRef.current = null;
      setCaptionsOn(false);
      onToast('Live transcription paused');
      return;
    }
    if (!isLiveSpeechRecognitionSupported()) {
      onToast('Live speech captions are not supported in this browser (try Chrome/Edge). You can still take manual notes.');
      setChatOpen(true);
      setDrawerTab('notes');
      return;
    }
    if (!transcriberRef.current) {
      transcriberRef.current = new LocalCallTranscriber();
    }
    const ok = transcriberRef.current.start(
      myVmnId,
      (seg) => {
        setTranscriptSegments((prev) =>
          prev.some((s) => s.id === seg.id) ? prev : [...prev, seg]
        );
        showCaptionBanner(seg.speakerLabel, seg.text);
        if (activeRoomId && roomKeyRef.current) {
          void encryptGroupText(roomKeyRef.current, seg.text)
            .then((enc) => {
              getSocket()?.emit('group:transcript', {
                roomId: activeRoomId,
                segmentId: seg.id,
                iv: enc.iv,
                ct: enc.ct,
                timestampMs: seg.timestampMs,
                ts: Date.now(),
              });
            })
            .catch(() => undefined);
        }
      },
      (errMsg) => onToast(errMsg)
    );
    if (ok) {
      if (muted) transcriberRef.current.setPaused(true);
      setCaptionsOn(true);
      onToast('Free live transcription started (Web Speech API)');
    }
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
        if (!chatOpenRef.current || drawerTabRef.current !== 'chat') {
          setUnreadChat((c) => c + 1);
        }
      } catch {
        // Wrong key or tampered frame
      }
    };

    const onGroupTranscript = async (p: {
      roomId: string;
      segmentId: string;
      senderVmnId: string;
      iv: string;
      ct: string;
      timestampMs: number;
      ts: number;
    }) => {
      if (p.roomId !== activeRoomId || !roomKeyRef.current) return;
      if (p.senderVmnId === myVmnId) return;
      try {
        const text = await decryptGroupText(roomKeyRef.current, p.iv, p.ct);
        const seg: TranscriptSegment = {
          id: p.segmentId,
          speakerLabel: p.senderVmnId,
          text,
          timestampMs: p.timestampMs ?? Math.max(0, Date.now() - (meetingStartRef.current || Date.now())),
          createdAt: new Date(p.ts || Date.now()).toISOString(),
        };
        setTranscriptSegments((prev) =>
          prev.some((s) => s.id === seg.id) ? prev : [...prev, seg]
        );
        showCaptionBanner(seg.speakerLabel, seg.text);
      } catch {
        // Ignore tampered/wrong-key segment
      }
    };

    socket.on('group:peer-joined', onPeerJoined);
    socket.on('group:peer-left', onPeerLeft);
    socket.on('group:offer', onOffer);
    socket.on('group:answer', onAnswer);
    socket.on('group:ice-candidate', onIce);
    socket.on('group:message', onGroupMsg);
    socket.on('group:transcript', onGroupTranscript);

    return () => {
      socket.off('group:peer-joined', onPeerJoined);
      socket.off('group:peer-left', onPeerLeft);
      socket.off('group:offer', onOffer);
      socket.off('group:answer', onAnswer);
      socket.off('group:ice-candidate', onIce);
      socket.off('group:message', onGroupMsg);
      socket.off('group:transcript', onGroupTranscript);
    };
  }, [activeRoomId, myVmnId]);

  const joinOrCreate = async (roomId: string, keyB64: string) => {
    const socket = getSocket();
    if (!socket || !socket.connected) {
      onToast('Socket.IO offline — reconnect before joining a room');
      return;
    }
    if (joiningRoom) return;
    setJoiningRoom(true);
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

      let stream: MediaStream | null = null;
      if (navigator.mediaDevices?.getUserMedia) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
          stream.getAudioTracks().forEach((t) => (t.enabled = joinWithMic));
          stream.getVideoTracks().forEach((t) => (t.enabled = joinWithCam));
          setMuted(!joinWithMic);
          setCamOn(joinWithCam);
        } catch {
          try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
            stream.getAudioTracks().forEach((t) => (t.enabled = joinWithMic));
            setMuted(!joinWithMic);
            setCamOn(false);
            onToast('Camera unavailable — joined room with audio only');
          } catch {
            setCamOn(false);
            setMuted(true);
            onToast('Mic/Camera blocked — joined in chat & listen-only mode');
          }
        }
      }
      localStreamRef.current = stream;
      cameraTrackRef.current = stream?.getVideoTracks()[0] || null;
      if (localVideoRef.current && stream) {
        localVideoRef.current.srcObject = stream;
      }

      let ackHandled = false;
      const ackTimer = window.setTimeout(() => {
        if (!ackHandled) {
          ackHandled = true;
          setJoiningRoom(false);
          onToast('Room join timed out — please check your connection and try again');
        }
      }, 8000);

      socket.emit(
        'group:join',
        { roomId },
        (res: { ok: boolean; peers?: Array<{ socketId: string; vmnId: string }>; error?: string }) => {
          if (ackHandled) return;
          ackHandled = true;
          window.clearTimeout(ackTimer);
          if (!res.ok) {
            onToast(res.error || 'Failed to join room');
            cleanupRoom();
            return;
          }
          meetingStartRef.current = Date.now();
          setActiveRoomId(roomId);
          setPeers(
            (res.peers || []).map((p) => ({
              socketId: p.socketId,
              vmnId: p.vmnId,
              stream: null,
            }))
          );
          onToast(`Joined encrypted room ${roomId}`);
          setJoiningRoom(false);
        }
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not join encrypted room');
      setJoiningRoom(false);
      cleanupRoom();
    }
  };

  const handleCreateRoom = async () => {
    if (creatingRoom) return;
    setCreatingRoom(true);
    try {
      const roomId = `ROOM-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      const { exportedB64 } = await generateGroupRoomKey();
      setRoomIdInput(roomId);
      setRoomKeyInput(exportedB64);
      await joinOrCreate(roomId, exportedB64);
    } catch (err) {
      onToast(
        err instanceof Error
          ? err.message
          : 'Unable to create encrypted room (requires HTTPS/localhost WebCrypto)'
      );
    } finally {
      setCreatingRoom(false);
    }
  };

  const handleCreateAndShare = async () => {
    try {
      const roomId = `ROOM-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      const { exportedB64 } = await generateGroupRoomKey();
      setRoomIdInput(roomId);
      setRoomKeyInput(exportedB64);
      const url = `${window.location.origin}/?room=${encodeURIComponent(roomId)}#key=${encodeURIComponent(exportedB64)}`;
      navigator.clipboard?.writeText(url);
      setShareOpen(true);
      onToast(`Created ${roomId} & copied invite link! Pick a contact below or join now.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to generate encrypted room');
    }
  };

  const buildLobbyInviteUrl = () => {
    if (!roomIdInput || !roomKeyInput) return '';
    return `${window.location.origin}/?room=${encodeURIComponent(roomIdInput)}#key=${encodeURIComponent(roomKeyInput)}`;
  };

  const handleCopyLobbyLink = () => {
    const url = buildLobbyInviteUrl();
    if (!url) return;
    navigator.clipboard?.writeText(url);
    onToast(`Copied invite link for ${roomIdInput}!`);
  };

  const handleSendLobbyInApp = () => {
    const target = inAppTarget.trim();
    const url = buildLobbyInviteUrl();
    if (!target || !url || !onSendInAppInvite) return;
    onSendInAppInvite(
      target,
      `📹 Join my encrypted AirDial Meet room (${roomIdInput}): ${url}`
    );
    setShareOpen(false);
    setInAppTarget('');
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

  const handleShareWhatsApp = () => {
    const url = buildInviteUrl();
    const text = `Join my encrypted AirDial Meet room (${activeRoomId}):\n${url}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  };

  const handleNativeShare = async () => {
    const url = buildInviteUrl();
    const text = `Join my encrypted AirDial Meet room (${activeRoomId})`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'AirDial Encrypted Meet', text, url });
        return;
      } catch {
        // Cancelled or unsupported — fallback to clipboard
      }
    }
    handleCopyInviteLink();
  };

  const handleSendInApp = () => {
    const target = inAppTarget.trim();
    if (!target || !onSendInAppInvite) return;
    const url = buildInviteUrl();
    onSendInAppInvite(
      target,
      `📹 Join my encrypted AirDial Meet room (${activeRoomId}): ${url}`
    );
    setShareOpen(false);
    setInAppTarget('');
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
        {initialRoomId && initialRoomKey && (
          <div
            className="vmn-card"
            style={{
              background: 'rgba(16, 185, 129, 0.14)',
              border: '1px solid rgba(16, 185, 129, 0.4)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 12,
            }}
          >
            <div>
              <strong style={{ fontSize: 15 }}>You were invited to {initialRoomId}</strong>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Room ID &amp; E2EE key loaded from your invite link.
              </div>
            </div>
            <button
              type="button"
              className="vmn-btn vmn-btn-primary"
              onClick={() => joinOrCreate(initialRoomId, initialRoomKey)}
            >
              Join Invited Meeting
            </button>
          </div>
        )}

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
              Start an instant E2EE video meeting, share via WhatsApp/in-app/link, share your screen, and discuss in live encrypted chat.
            </p>
          </div>
          <button
            type="button"
            className="vmn-btn vmn-btn-primary"
            disabled={creatingRoom}
            onClick={handleCreateRoom}
          >
            <Plus size={16} /> {creatingRoom ? 'Starting...' : 'New Instant Meeting'}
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
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="vmn-btn vmn-btn-primary" onClick={handleCreateRoom}>
                <Plus size={15} /> Create &amp; Join Room
              </button>
              <button type="button" className="vmn-btn" onClick={() => void handleCreateAndShare()}>
                <Share2 size={15} /> Create &amp; Share Link
              </button>
            </div>
          </div>

          <div className="vmn-card">
            <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Users size={17} /> Join via Room ID or Invite Link
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <input
                className="vmn-input"
                placeholder="Paste invite link OR Room ID (e.g. ROOM-AB12CD)"
                value={roomIdInput}
                onChange={(e) => {
                  const raw = e.target.value.trim();
                  const match = raw.match(/[?&]room=([A-Z0-9_-]+)(?:[^#\s]*)#key=([A-Za-z0-9_-]+)/i);
                  if (match) {
                    setRoomIdInput(match[1].toUpperCase());
                    setRoomKeyInput(match[2]);
                    onToast(`Loaded invite for ${match[1].toUpperCase()}`);
                  } else {
                    setRoomIdInput(raw);
                  }
                }}
              />
              <input
                className="vmn-input"
                placeholder="Room AES-256 Key"
                value={roomKeyInput}
                onChange={(e) => setRoomKeyInput(e.target.value.trim())}
              />
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  type="button"
                  className={`vmn-btn ${!joinWithMic ? 'vmn-btn-danger' : ''}`}
                  style={{ fontSize: 12, padding: '6px 10px' }}
                  onClick={() => setJoinWithMic((m) => !m)}
                >
                  {joinWithMic ? <Mic size={13} /> : <MicOff size={13} />} {joinWithMic ? 'Mic On' : 'Mic Off'}
                </button>
                <button
                  type="button"
                  className={`vmn-btn ${!joinWithCam ? 'vmn-btn-danger' : ''}`}
                  style={{ fontSize: 12, padding: '6px 10px' }}
                  onClick={() => setJoinWithCam((c) => !c)}
                >
                  {joinWithCam ? <Video size={13} /> : <VideoOff size={13} />} {joinWithCam ? 'Camera On' : 'Camera Off'}
                </button>
              </div>
              <button
                type="button"
                className="vmn-btn vmn-btn-primary"
                disabled={!roomIdInput || !roomKeyInput || joiningRoom}
                onClick={() => joinOrCreate(roomIdInput, roomKeyInput)}
              >
                {joiningRoom ? 'Joining with Video & Audio...' : 'Join Meeting Now'}
              </button>
              {roomIdInput && roomKeyInput && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4, paddingTop: 8, borderTop: '1px solid rgba(148, 163, 184, 0.2)' }}>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="vmn-btn"
                      style={{ fontSize: 12, padding: '6px 10px' }}
                      onClick={handleCopyLobbyLink}
                    >
                      <Copy size={13} /> Copy Invite Link
                    </button>
                    {onSendInAppInvite && (
                      <button
                        type="button"
                        className="vmn-btn"
                        style={{ fontSize: 12, padding: '6px 10px' }}
                        onClick={() => setShareOpen((s) => !s)}
                      >
                        <Send size={13} /> Share in Chat
                      </button>
                    )}
                    <button
                      type="button"
                      className="vmn-btn"
                      style={{ fontSize: 12, padding: '6px 10px' }}
                      onClick={() => {
                        const url = buildLobbyInviteUrl();
                        const text = `Join my encrypted AirDial Meet room (${roomIdInput}):\n${url}`;
                        window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
                      }}
                    >
                      <Share2 size={13} /> WhatsApp
                    </button>
                  </div>
                  {shareOpen && onSendInAppInvite && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                      {contacts.length > 0 && (
                        <select
                          className="vmn-input"
                          style={{ flex: 1, minWidth: 160, padding: '6px 10px', fontSize: 12 }}
                          value={inAppTarget}
                          onChange={(e) => setInAppTarget(e.target.value)}
                        >
                          <option value="">Select a contact...</option>
                          {contacts.map((c) => (
                            <option key={c.contactVmnId} value={c.contactVmnId}>
                              {c.displayName} ({c.contactVmnId})
                            </option>
                          ))}
                        </select>
                      )}
                      <input
                        className="vmn-input"
                        style={{ flex: 1, minWidth: 140, padding: '6px 10px', fontSize: 12 }}
                        placeholder="Or enter AirDial ID..."
                        value={inAppTarget}
                        onChange={(e) => setInAppTarget(e.target.value)}
                      />
                      <button
                        type="button"
                        className="vmn-btn vmn-btn-primary"
                        style={{ fontSize: 12, padding: '6px 12px' }}
                        disabled={!inAppTarget.trim()}
                        onClick={handleSendLobbyInApp}
                      >
                        <Send size={13} /> Send
                      </button>
                    </div>
                  )}
                </div>
              )}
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
            <Link2 size={14} /> Copy Link
          </button>
          <button
            type="button"
            className="vmn-btn"
            style={{ background: 'rgba(34, 197, 94, 0.18)', color: '#86efac', borderColor: 'rgba(34, 197, 94, 0.35)' }}
            onClick={handleShareWhatsApp}
          >
            WhatsApp
          </button>
          <button
            type="button"
            className="vmn-btn"
            style={{ background: 'rgba(255,255,255,0.08)', color: '#e2e8f0', borderColor: 'rgba(255,255,255,0.15)' }}
            onClick={handleNativeShare}
          >
            <Share2 size={14} /> Share
          </button>
          {onSendInAppInvite && (
            <button
              type="button"
              className="vmn-btn"
              style={{ background: 'rgba(139, 92, 246, 0.2)', color: '#c4b5fd', borderColor: 'rgba(139, 92, 246, 0.4)' }}
              onClick={() => setShareOpen((s) => !s)}
            >
              <Send size={14} /> Send in App
            </button>
          )}
          <button
            type="button"
            className="vmn-btn"
            style={{ background: 'rgba(255,255,255,0.08)', color: '#e2e8f0', borderColor: 'rgba(255,255,255,0.15)' }}
            onClick={() => {
              navigator.clipboard?.writeText(`Room: ${activeRoomId}\nKey: ${activeKeyB64}`);
              onToast('Room ID & Key copied');
            }}
          >
            <Copy size={14} /> ID &amp; Key
          </button>
        </div>
      </div>

      {shareOpen && onSendInAppInvite && (
        <div
          style={{
            display: 'flex',
            gap: 8,
            flexWrap: 'wrap',
            alignItems: 'center',
            padding: '10px 12px',
            borderRadius: 12,
            background: 'rgba(255,255,255,0.06)',
            border: '1px solid rgba(255,255,255,0.12)',
          }}
        >
          <span style={{ fontSize: 12, color: '#cbd5e1', fontWeight: 600 }}>Send Meet link in AirDial:</span>
          {contacts.length > 0 && (
            <select
              className="vmn-input"
              style={{ maxWidth: 210, padding: '6px 10px' }}
              value={inAppTarget}
              onChange={(e) => setInAppTarget(e.target.value)}
            >
              <option value="">Select a contact...</option>
              {contacts.map((c) => (
                <option key={c.contactVmnId} value={c.contactVmnId}>
                  {c.displayName} ({c.contactVmnId})
                </option>
              ))}
            </select>
          )}
          <input
            className="vmn-input"
            style={{ maxWidth: 200, padding: '6px 10px' }}
            placeholder="Or enter VMN ID..."
            value={inAppTarget}
            onChange={(e) => setInAppTarget(e.target.value)}
          />
          <button
            type="button"
            className="vmn-btn vmn-btn-primary"
            disabled={!inAppTarget.trim()}
            onClick={handleSendInApp}
          >
            <Send size={13} /> Send Invite
          </button>
        </div>
      )}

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

          {peers.length === 0 && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                alignItems: 'center',
                textAlign: 'center',
                padding: 20,
                borderRadius: 16,
                border: '1px dashed rgba(148, 163, 184, 0.35)',
                background: 'rgba(15, 23, 42, 0.45)',
                minHeight: 180,
                gap: 8,
              }}
            >
              <Users size={24} style={{ color: '#38bdf8' }} />
              <strong style={{ fontSize: 14, color: '#f8fafc' }}>Waiting for others to join</strong>
              <span style={{ fontSize: 12, color: '#94a3b8', maxWidth: 260 }}>
                Use <strong>Copy Link</strong>, <strong>WhatsApp</strong>, or <strong>Send in App</strong> above to invite participants.
              </span>
            </div>
          )}

          {latestCaption && (
            <div
              style={{
                gridColumn: '1 / -1',
                padding: '8px 14px',
                borderRadius: 12,
                background: 'rgba(15, 23, 42, 0.88)',
                border: '1px solid rgba(56, 189, 248, 0.35)',
                color: '#f8fafc',
                fontSize: 13,
                display: 'flex',
                gap: 8,
                alignItems: 'center',
              }}
            >
              <Captions size={15} style={{ color: '#38bdf8', flexShrink: 0 }} />
              <span>
                <strong style={{ color: '#38bdf8' }}>{latestCaption.speaker}:</strong>{' '}
                {latestCaption.text}
              </span>
            </div>
          )}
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
              height: 380,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 6 }}>
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  type="button"
                  className={`vmn-btn ${drawerTab === 'chat' ? 'vmn-btn-primary' : ''}`}
                  style={{ padding: '4px 10px', fontSize: 12 }}
                  onClick={() => {
                    setDrawerTab('chat');
                    setUnreadChat(0);
                  }}
                >
                  <MessageSquare size={13} /> Discuss
                </button>
                <button
                  type="button"
                  className={`vmn-btn ${drawerTab === 'notes' ? 'vmn-btn-primary' : ''}`}
                  style={{ padding: '4px 10px', fontSize: 12 }}
                  onClick={() => setDrawerTab('notes')}
                >
                  <FileText size={13} /> Notes ({transcriptSegments.length})
                </button>
              </div>
              <button
                type="button"
                className="vmn-btn"
                style={{ padding: '4px 8px', background: 'transparent', color: '#94a3b8', border: 'none' }}
                onClick={() => setChatOpen(false)}
              >
                <X size={15} />
              </button>
            </div>

            {drawerTab === 'chat' ? (
              <>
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
              </>
            ) : (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8, overflow: 'hidden' }}>
                <div
                  style={{
                    flex: 1,
                    overflowY: 'auto',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    padding: 6,
                    borderRadius: 10,
                    background: 'rgba(255,255,255,0.03)',
                  }}
                >
                  {transcriptSegments.length === 0 ? (
                    <div style={{ fontSize: 12, color: '#64748b', textAlign: 'center', marginTop: 18 }}>
                      Turn on <strong>CC Transcribe</strong> below to capture free live speech into your meeting notes.
                    </div>
                  ) : (
                    transcriptSegments.map((s) => (
                      <div key={s.id} style={{ fontSize: 12, lineHeight: 1.4 }}>
                        <span style={{ color: '#64748b', marginRight: 6 }}>[{formatTimestampMs(s.timestampMs)}]</span>
                        <strong style={{ color: '#38bdf8' }}>{s.speakerLabel}:</strong>{' '}
                        <span style={{ color: '#e2e8f0' }}>{s.text}</span>
                      </div>
                    ))
                  )}
                </div>

                {meetingSummary && (
                  <div
                    style={{
                      fontSize: 11,
                      whiteSpace: 'pre-wrap',
                      padding: 8,
                      borderRadius: 8,
                      background: 'rgba(16, 185, 129, 0.12)',
                      border: '1px solid rgba(16, 185, 129, 0.3)',
                      color: '#d1fae5',
                      maxHeight: 84,
                      overflowY: 'auto',
                    }}
                  >
                    {meetingSummary}
                  </div>
                )}

                <textarea
                  className="vmn-input"
                  rows={3}
                  style={{ resize: 'none', fontSize: 12 }}
                  placeholder="Write meeting notes (auto-saved when you leave)..."
                  value={meetingNotes}
                  onChange={(e) => setMeetingNotes(e.target.value)}
                />
                <button
                  type="button"
                  className="vmn-btn"
                  style={{ fontSize: 12, padding: '6px 10px' }}
                  disabled={transcriptSegments.length === 0}
                  onClick={() => {
                    const s = generateLocalExtractiveSummary(transcriptSegments);
                    setMeetingSummary(s);
                    onToast('Free local summary generated');
                  }}
                >
                  <Sparkles size={13} /> Summarize Transcript (Free)
                </button>
              </div>
            )}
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
            transcriberRef.current?.setPaused(next);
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
          className={`vmn-btn ${captionsOn ? 'vmn-btn-primary' : ''}`}
          style={{ borderRadius: 999, padding: '10px 16px' }}
          onClick={handleToggleCaptions}
          title={captionsOn ? 'Stop Live Transcription' : 'Start Free Live Transcription'}
        >
          <Captions size={17} /> {captionsOn ? 'CC On' : 'Transcribe'}
        </button>
        <button
          type="button"
          className={`vmn-btn ${chatOpen && drawerTab === 'notes' ? 'vmn-btn-primary' : ''}`}
          style={{ borderRadius: 999, padding: '10px 16px' }}
          onClick={() => {
            if (chatOpen && drawerTab === 'notes') {
              setChatOpen(false);
            } else {
              setChatOpen(true);
              setDrawerTab('notes');
            }
          }}
          title="Meeting Notes & Transcript"
        >
          <FileText size={17} /> Notes
        </button>
        <button
          type="button"
          className={`vmn-btn ${chatOpen && drawerTab === 'chat' ? 'vmn-btn-primary' : ''}`}
          style={{ borderRadius: 999, padding: '10px 16px', position: 'relative' }}
          onClick={() => {
            if (chatOpen && drawerTab === 'chat') {
              setChatOpen(false);
            } else {
              setChatOpen(true);
              setDrawerTab('chat');
              setUnreadChat(0);
            }
          }}
          title="Toggle In-Call Chat"
        >
          <MessageSquare size={17} /> Discuss
          {(!chatOpen || drawerTab !== 'chat') && unreadChat > 0 && (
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
          onClick={() => void handleLeaveAndSave()}
        >
          <PhoneOff size={17} /> Leave
        </button>
      </div>
    </div>
  );
};

