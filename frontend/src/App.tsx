import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Theme } from '@astryxdesign/core/theme';
import { vmnMidnightTheme } from './theme/vmn-midnight';
import {
  Bell,
  Bluetooth,
  Clock,
  Disc,
  Home,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Phone,
  Copy,
  PhoneCall,
  Radio,
  Send,
  Settings,
  Shield,
  Sun,
  UserPlus,
  Users,
  Video,
  Wifi,
} from 'lucide-react';
import { AdminPortal } from './components/AdminPortal';
import { AuthScreen } from './components/AuthScreen';
import { BluetoothDevicesPanel } from './components/BluetoothDevicesPanel';
import { ActiveCallUiState, CallOverlay } from './components/CallOverlay';
import { CallActivityBarChart, RingProgress } from './components/Charts';
import { ChatPanel } from './components/ChatPanel';
import { DialerView } from './components/DialerView';
import { GroupRoomsPanel } from './components/GroupRoomsPanel';
import { MeetingDetailsModal } from './components/MeetingDetailsModal';
import { VmnAvatar, VmnEmptyState, VmnStatusPill } from './components/ui/Primitives';
import { UserSearchPanel } from './components/UserSearchPanel';
import { AuroraBackground } from './components/motion/AuroraBackground';
import { AnimatedTabPanel } from './components/motion/MotionPrimitives';
import { SpotlightCard } from './components/motion/SpotlightCard';
import {
  connectToOpenRingVoicemail,
  requestVoicemailFallback,
} from './services/aiVoicemail';
import { apiRequest, clearTokens, getOrCreateDeviceId, getTokens } from './services/api';
import {
  bluetoothBridge,
  isAndroidNative,
  nativeCallBridge,
  wifiDirectBridge,
} from './services/capacitorBridge';
import { bluetoothService } from './services/bluetoothService';
import {
  DEFAULT_FEATURE_FLAGS,
  FeatureFlags,
  fetchFeatureFlags,
} from './services/featureFlags';
import { registerWebPush, showForegroundNotification } from './services/notifications';
import {
  deleteLocalRecording,
  getConversationMessages,
  getLocalRecordings,
  getNotifications,
  getQueuedMessages,
  markAllNotificationsRead,
  patchLocalMessage,
  saveLocalMessage,
  saveMeetingArtifactLocal,
  saveNotification,
  saveRecordingMeta,
  updateLocalMessageStatus,
} from './services/offlineDb';
import { LocalCallRecorder } from './services/recorder';
import { LocalCallTranscriber, TranscriptSegment } from './services/transcriptionService';
import {
  clearCustomSound,
  getCustomSound,
  playInviteAlert,
  playMessageChime,
  setCustomSound,
  SoundSlot,
  startRingtone,
  stopRingtone,
} from './services/ringtone';
import { connectSocket, disconnectSocket, getSocket } from './services/socket';
import { VmnWebRtcEngine } from './services/webrtc';
import {
  CallRecordItem,
  ContactItem,
  InAppNotification,
  LocalRecordingItem,
  MessageAttachment,
  MessageItem,
  MessageReplyTo,
  NearbyPeer,
  UsageSummary,
  VmnUser,
} from './types/vmn';

type NavTab =
  | 'home'
  | 'contacts'
  | 'dialer'
  | 'calls'
  | 'messages'
  | 'rooms'
  | 'nearby'
  | 'recordings'
  | 'notifications'
  | 'settings'
  | 'admin';

function canonicalConvId(a: string, b: string) {
  return [a, b].sort().join('::');
}

export function App() {
  const [user, setUser] = useState<VmnUser | null>(null);
  const userRef = useRef(user);
  useEffect(() => {
    userRef.current = user;
  }, [user]);
  const sessionVersion = useRef(0);
  const [booting, setBooting] = useState(true);
  const [theme, setTheme] = useState<'light' | 'dark'>(
    () => (localStorage.getItem('vmn_theme') as 'light' | 'dark') || 'dark'
  );
  const [pendingRoomInvite, setPendingRoomInvite] = useState<{
    roomId: string;
    roomKey?: string;
    autoJoin?: boolean;
  } | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room');
    if (!roomParam) return null;
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    return { roomId: roomParam.trim().toUpperCase(), roomKey: hashParams.get('key') || undefined };
  });
  const [activeTab, setActiveTab] = useState<NavTab>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('room') ? 'rooms' : 'home';
  });
  const [socketConnected, setSocketConnected] = useState(false);
  const [networkOnline, setNetworkOnline] = useState(navigator.onLine);

  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [calls, setCalls] = useState<CallRecordItem[]>([]);
  const [conversations, setConversations] = useState<any[]>([]);
  const [activeChatPeer, setActiveChatPeer] = useState('');
  const activeChatPeerRef = useRef(activeChatPeer);
  useEffect(() => {
    activeChatPeerRef.current = activeChatPeer;
  }, [activeChatPeer]);
  const [chatMessages, setChatMessages] = useState<MessageItem[]>([]);
  const [queuedCount, setQueuedCount] = useState(0);
  const [typingPeers, setTypingPeers] = useState<Record<string, boolean>>({});
  const [featureFlags, setFeatureFlags] = useState<FeatureFlags>(DEFAULT_FEATURE_FLAGS);
  const [messageDraft, setMessageDraft] = useState('');

  const [recordings, setRecordings] = useState<Array<LocalRecordingItem & { blob?: Blob }>>([]);
  const [notifications, setNotifications] = useState<InAppNotification[]>([]);
  const [pushStatus, setPushStatus] = useState('Not checked');
  const [sessions, setSessions] = useState<any[]>([]);

  // Nearby (Bluetooth + Wi-Fi Direct)
  const [btStatus, setBtStatus] = useState<{ supported: boolean; enabled: boolean; reason?: string }>({
    supported: false,
    enabled: false,
  });
  const [wifiStatus, setWifiStatus] = useState<{ supported: boolean; enabled: boolean; reason?: string }>({
    supported: false,
    enabled: false,
  });
  const [nearbyPeers, setNearbyPeers] = useState<NearbyPeer[]>([]);
  const [nearbyLog, setNearbyLog] = useState<string[]>([]);

  // Active call state
  const [activeCall, setActiveCall] = useState<ActiveCallUiState | null>(null);
  const [selectedCallDetails, setSelectedCallDetails] = useState<CallRecordItem | null>(null);
  const [transcriptSegments, setTranscriptSegments] = useState<TranscriptSegment[]>([]);
  const transcriptSegmentsRef = useRef<TranscriptSegment[]>([]);
  useEffect(() => {
    transcriptSegmentsRef.current = transcriptSegments;
  }, [transcriptSegments]);
  const transcriberRef = useRef<LocalCallTranscriber | null>(null);
  const [waitingCall, setWaitingCall] = useState<{
    callId: string;
    peerVmnId: string;
    peerName: string;
    type: 'audio' | 'video';
  } | null>(null);
  const activeCallRef = useRef(activeCall);
  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);
  const [callMinimized, setCallMinimized] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [toast, setToast] = useState('');

  // Contact request input
  const [newContactTarget, setNewContactTarget] = useState('');
  const [autoRecordCalls, setAutoRecordCalls] = useState<boolean>(
    () => localStorage.getItem('vmn_auto_record') !== 'false'
  );
  const [, setSoundVersion] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    () => localStorage.getItem('vmn_sidebar_collapsed') === 'true'
  );

  const webrtcRef = useRef<VmnWebRtcEngine | null>(null);
  const recorderRef = useRef<LocalCallRecorder>(new LocalCallRecorder());
  const activeRecordingIdRef = useRef<string | null>(null);
  const autoRecordTriggeredForCallRef = useRef<string | null>(null);
  const voicemailTimerRef = useRef<number | null>(null);
  const voicemailCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('vmn_theme', theme);
  }, [theme]);

  useEffect(() => {
    const onOnline = () => setNetworkOnline(true);
    const onOffline = () => setNetworkOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 4000);
  }, []);

  const refreshAllData = useCallback(async () => {
    try {
      const version = sessionVersion.current;
      const [meRes, contactsRes, callsRes, convRes, sessRes, recs, notifs, queued] =
        await Promise.all([
          apiRequest<{ user: VmnUser; usage: UsageSummary }>('/api/users/me'),
          apiRequest<{ contacts: ContactItem[] }>('/api/contacts'),
          apiRequest<{ calls: CallRecordItem[] }>('/api/calls/history'),
          apiRequest<{ conversations: any[] }>('/api/messages/conversations'),
          apiRequest<{ sessions: any[] }>('/api/auth/sessions'),
          getLocalRecordings(),
          getNotifications(),
          getQueuedMessages(),
        ]);
      if (version !== sessionVersion.current) return;
      setUser(meRes.user);
      setUsage(meRes.usage);
      setContacts(contactsRes.contacts);
      setCalls(callsRes.calls);
      setConversations(convRes.conversations);
      setSessions(sessRes.sessions);
      setRecordings(recs);
      setNotifications(notifs);
      setQueuedCount(queued.filter(msg => msg.senderVmnId === meRes.user.vmnId).length);
    } catch {
      // Handled by caller
    }
  }, []);

  const syncOfflineQueue = useCallback(async () => {
    const sender = userRef.current?.vmnId;
    const version = sessionVersion.current;
    if (!navigator.onLine || !sender) return;
    const queued = await getQueuedMessages(sender);
    if (version !== sessionVersion.current) return;
    setQueuedCount(queued.length);
    for (const msg of queued) {
      try {
        if (version !== sessionVersion.current) return;
        await updateLocalMessageStatus(msg.messageId, 'sending');
        if (version !== sessionVersion.current) {
          await updateLocalMessageStatus(msg.messageId, 'queued');
          return;
        }
        await apiRequest('/api/messages/send', {
          method: 'POST',
          body: JSON.stringify({
            messageId: msg.messageId,
            recipientVmnId: msg.recipientVmnId,
            messageType: msg.messageType,
            encryptedPayload: msg.encryptedPayload,
            iv: msg.iv,
            attachment: msg.attachment,
            replyTo: msg.replyTo,
            forwardedFrom: msg.forwardedFrom,
            transport: msg.transport,
            clientCreatedAt: msg.clientCreatedAt,
          }),
        });
        await updateLocalMessageStatus(msg.messageId, 'sent');
      } catch {
        await updateLocalMessageStatus(msg.messageId, 'queued');
      }
    }
    const remaining = await getQueuedMessages(sender);
    if (version !== sessionVersion.current) return;
    setQueuedCount(remaining.length);
  }, []);

  // Bootstrap session on mount
  useEffect(() => {
    (async () => {
      fetchFeatureFlags().then(setFeatureFlags).catch(() => undefined);
      const { accessToken } = getTokens();
      if (accessToken) {
        try {
          await refreshAllData();
          // Handle web /u/:username?t=<token> invite link if present
          if (typeof window !== 'undefined' && window.location.pathname.startsWith('/u/')) {
            const params = new URLSearchParams(window.location.search);
            const tok = params.get('t');
            const uname = window.location.pathname.replace(/^\/u\//, '').split('/')[0];
            if (tok) {
              apiRequest<{ profile: { username: string } }>(`/api/invites/${encodeURIComponent(tok)}`)
                .then((res) =>
                  apiRequest('/api/contacts/request', {
                    method: 'POST',
                    body: JSON.stringify({ target: res.profile.username }),
                  })
                )
                .then(() => {
                  showToast('Invite accepted — contact request sent');
                  window.history.replaceState({}, '', '/');
                  return refreshAllData();
                })
                .catch(() => undefined);
            } else if (uname) {
              setNewContactTarget(uname);
              setActiveTab('contacts');
            }
          }
        } catch {
          clearTokens();
        }
      }
      setBooting(false);
    })();
  }, [refreshAllData, showToast]);

  // Check native Nearby availability & wire Bluetooth incoming messages
  useEffect(() => {
    Promise.all([bluetoothBridge.checkAvailability(), wifiDirectBridge.checkAvailability()]).then(
      ([bt, wf]) => {
        setBtStatus(bt);
        setWifiStatus(wf);
      }
    );
  }, []);

  useEffect(() => {
    if (!user) {
      bluetoothService.setLocalIdentity(null);
      return;
    }
    bluetoothService.setLocalIdentity({
      vmnId: user.vmnId,
      username: user.username,
      displayName: user.displayName,
    });
    const unsub = bluetoothService.onMessage(async (btMsg) => {
      const incoming: MessageItem = {
        messageId: btMsg.messageId,
        conversationId: canonicalConvId(user.vmnId, btMsg.senderVmnId),
        senderVmnId: btMsg.senderVmnId,
        recipientVmnId: user.vmnId,
        messageType: 'text',
        encryptedPayload: btMsg.text,
        status: 'delivered',
        transport: 'bluetooth',
        retryCount: 0,
        clientCreatedAt: btMsg.receivedAt,
        deliveredAt: btMsg.receivedAt,
      };
      await saveLocalMessage(incoming);
      if (activeChatPeerRef.current === btMsg.senderVmnId) {
        setChatMessages((prev) =>
          prev.some((m) => m.messageId === incoming.messageId) ? prev : [...prev, incoming]
        );
      } else {
        showToast(`Bluetooth message from @${btMsg.senderUsername}`);
      }
    });
    return () => {
      unsub();
    };
  }, [user, showToast]);

  // WebRTC + Socket.IO lifecycle (keyed on user.vmnId so refreshAllData never tears down socket/calls)
  const currentVmnId = user?.vmnId || '';
  useEffect(() => {
    if (!currentVmnId) return;

    const engine = new VmnWebRtcEngine({
      onLocalStream: (s) => setLocalStream(s),
      onRemoteStream: (s) => setRemoteStream(s),
      onMediaConnected: (iceType) => {
        setActiveCall((prev) =>
          prev
            ? { ...prev, state: 'connected', connectedAt: Date.now(), iceType }
            : null
        );
      },
      onReconnecting: () => {
        setActiveCall((prev) => (prev ? { ...prev, state: 'reconnecting' } : null));
      },
      onFailed: (reason) => {
        showToast(`Call failed: ${reason}`);
        stopRingtone();
        engine.cleanup();
        setActiveCall(null);
      },
      onNetworkStats: (networkStats) => {
        setActiveCall((prev) => (prev ? { ...prev, networkStats } : null));
      },
      onFileReceived: (file) => {
        showToast(`Received P2P file: ${file.fileName}`);
        const a = document.createElement('a');
        a.href = file.dataUrl;
        a.download = file.fileName;
        a.click();
      },
    });
    webrtcRef.current = engine;

    const socket = connectSocket();
    if (!socket) return;

    socket.on('connect', async () => {
      setSocketConnected(true);
      syncOfflineQueue();

      // Auto-register Web Push so incoming calls/messages alert even when tab is closed
      registerWebPush().then((res) => {
        setPushStatus(
          res.subscribed ? 'Web Push Active (Closed-Tab Ready)' : `Permission: ${res.permission}`
        );
      });

      // Check URL params or pending ringing calls if opened from a push notification
      const params = new URLSearchParams(window.location.search);
      const pushAction = params.get('pushAction');
      const pushCallId = params.get('callId');
      const openChat = params.get('openChat');
      const roomParam = params.get('room');

      if (roomParam) {
        const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
        const keyParam = hashParams.get('key') || undefined;
        setPendingRoomInvite({ roomId: roomParam.trim().toUpperCase(), roomKey: keyParam });
        setActiveTab('rooms');
        window.history.replaceState({}, '', '/');
      }

      if (openChat) {
        setActiveChatPeer(openChat);
        setActiveTab('messages');
        window.history.replaceState({}, '', '/');
      }

      if (pushCallId && pushAction) {
        const callerVmnId = params.get('callerVmnId') || '';
        const callerName = params.get('callerName') || callerVmnId;
        const callType = (params.get('callType') === 'video' ? 'video' : 'audio') as 'audio' | 'video';
        window.history.replaceState({}, '', '/');
        if (pushAction === 'reject') {
          socket.emit('call:reject', { callId: pushCallId, reason: 'Declined from notification' });
        } else if (pushAction === 'accept') {
          setActiveCall({
            callId: pushCallId,
            peerVmnId: callerVmnId,
            peerName: callerName,
            type: callType,
            direction: 'incoming',
            state: 'connecting',
            isRecording: false,
            peerIsRecording: false,
          });
          engine.start(pushCallId, callerVmnId, callType, false).catch(() => undefined);
          socket.emit('call:accept', { callId: pushCallId });
        }
      } else {
        try {
          const pendingRes = await apiRequest<{ pending: any }>('/api/calls/pending');
          if (pendingRes.pending) {
            const p = pendingRes.pending;
            setActiveCall({
              callId: p.callId,
              peerVmnId: p.callerVmnId,
              peerName: p.callerVmnId,
              type: p.type,
              direction: 'incoming',
              state: 'ringing',
              isRecording: false,
              peerIsRecording: false,
            });
          }
        } catch {
          // Ignore
        }
      }
    });
    socket.on('disconnect', () => setSocketConnected(false));

    socket.on(
      'contact:request',
      async (payload: { fromVmnId?: string; fromUsername?: string; fromDisplayName?: string }) => {
        const currentUser = userRef.current;
        const senderLabel = payload?.fromDisplayName || payload?.fromVmnId || 'Someone';
        const notif: InAppNotification = {
          id: `notif-invite-${payload?.fromVmnId || Date.now()}`,
          kind: 'system',
          title: 'New Contact Invitation',
          body: `${senderLabel}${payload?.fromUsername ? ` (@${payload.fromUsername})` : ''} wants to connect with you`,
          createdAt: new Date().toISOString(),
          read: false,
          peerVmnId: payload?.fromVmnId,
        };
        await saveNotification(notif);
        setNotifications((prev) => [notif, ...prev]);

        if (!currentUser?.notificationPreferences.doNotDisturb) {
          if (currentUser?.notificationPreferences.soundEnabled !== false) {
            playInviteAlert(currentUser?.notificationPreferences.vibrationEnabled !== false);
          }
          showForegroundNotification(notif.title, notif.body, notif.id);
        }
        showToast(`${notif.title}: ${notif.body}`);
        void refreshAllData();
      }
    );

    socket.on('contact:accepted', () => {
      showToast('Contact request accepted');
      void refreshAllData();
    });

    socket.on('call:incoming', async (payload: any) => {
      const notif: InAppNotification = {
        id: `notif-${payload.callId}`,
        kind: 'call',
        title: `Incoming ${payload.type} call`,
        body: `${payload.caller.displayName} (${payload.caller.vmnId})`,
        createdAt: new Date().toISOString(),
        read: false,
        peerVmnId: payload.caller.vmnId,
      };
      await saveNotification(notif);
      setNotifications((prev) => [notif, ...prev]);

      if (activeCallRef.current && activeCallRef.current.callId !== payload.callId) {
        setWaitingCall({
          callId: payload.callId,
          peerVmnId: payload.caller.vmnId,
          peerName: payload.caller.displayName,
          type: payload.type,
        });
        showToast(`Call waiting: ${payload.caller.displayName}`);
        return;
      }

      setActiveCall({
        callId: payload.callId,
        peerVmnId: payload.caller.vmnId,
        peerName: payload.caller.displayName,
        type: payload.type,
        direction: 'incoming',
        state: 'ringing',
        isRecording: false,
        peerIsRecording: false,
      });
      setCallMinimized(false);

      const currentUser = userRef.current;
      if (currentUser?.notificationPreferences.callsEnabled && !currentUser.notificationPreferences.doNotDisturb) {
        if (currentUser.notificationPreferences.soundEnabled) {
          startRingtone(
            currentUser.notificationPreferences.ringtone,
            currentUser.notificationPreferences.vibrationEnabled
          );
        }
        showForegroundNotification(notif.title, notif.body, payload.callId);
      }
      if (isAndroidNative()) {
        nativeCallBridge.showIncomingCall({
          callId: payload.callId,
          callerName: payload.caller.displayName,
          callerVmnId: payload.caller.vmnId,
          callType: payload.type,
        });
      }
    });

    socket.on('call:accepted', async (payload: { callId: string }) => {
      stopRingtone();
      if (voicemailTimerRef.current) {
        window.clearTimeout(voicemailTimerRef.current);
        voicemailTimerRef.current = null;
      }
      const cur = activeCallRef.current;
      if (cur && cur.callId === payload.callId) {
        setActiveCall((prev) =>
          prev && prev.callId === payload.callId ? { ...prev, state: 'connecting' } : prev
        );
        engine.start(cur.callId, cur.peerVmnId, cur.type, true).catch((err) => {
          showToast(err instanceof Error ? err.message : 'Failed to start local media');
        });
      }
    });

    socket.on(
      'call:accepted-elsewhere',
      (payload?: { callId?: string; acceptedByDeviceId?: string }) => {
        if (payload?.acceptedByDeviceId === getOrCreateDeviceId()) {
          return;
        }
        if (payload?.callId && activeCallRef.current?.callId !== payload.callId) {
          return;
        }
        stopRingtone();
        webrtcRef.current?.cleanup();
        setActiveCall(null);
      }
    );

    socket.on('call:connected', (payload: { callId: string; connectedAt: string }) => {
      setActiveCall((prev) =>
        prev && prev.callId === payload.callId
          ? { ...prev, state: 'connected', connectedAt: new Date(payload.connectedAt).getTime() }
          : prev
      );
    });

    socket.on(
      'call:hold-state',
      (payload: { callId: string; isHeld: boolean; byVmnId: string }) => {
        setActiveCall((prev) =>
          prev && prev.callId === payload.callId
            ? { ...prev, peerHeld: payload.isHeld }
            : prev
        );
      }
    );

    socket.on('call:ended', async (payload: { callId: string; state: string; reason?: string }) => {
      stopRingtone();
      if (voicemailTimerRef.current) {
        window.clearTimeout(voicemailTimerRef.current);
        voicemailTimerRef.current = null;
      }
      voicemailCleanupRef.current?.();
      voicemailCleanupRef.current = null;
      if (activeRecordingIdRef.current) {
        try {
          const result = await recorderRef.current.stop();
          const recordingId = activeRecordingIdRef.current;
          await saveRecordingMeta({
            recordingId,
            callId: payload.callId,
            peerVmnId: activeCallRef.current?.peerVmnId || 'peer',
            mediaType: activeCallRef.current?.type || 'audio',
            durationSeconds: result.durationSeconds,
            fileSizeBytes: result.fileSizeBytes,
            mimeType: result.mimeType,
            createdAt: new Date().toISOString(),
            blob: result.blob,
          });
          setRecordings(await getLocalRecordings());
        } catch {
          // Ignore if recorder already stopped
        }
        activeRecordingIdRef.current = null;
      }
      engine.cleanup();
      if (transcriberRef.current) {
        transcriberRef.current.stop();
        transcriberRef.current = null;
      }
      if (transcriptSegmentsRef.current.length > 0) {
        const segs = transcriptSegmentsRef.current;
        void saveMeetingArtifactLocal({
          callId: payload.callId,
          notes: '',
          transcriptSegments: segs,
          updatedAt: new Date().toISOString(),
        });
        void apiRequest(`/api/calls/${encodeURIComponent(payload.callId)}/notes`, {
          method: 'PUT',
          body: JSON.stringify({ transcriptSegments: segs }),
        }).catch(() => undefined);
      }
      setTranscriptSegments([]);
      setLocalStream(null);
      setRemoteStream(null);
      setCallMinimized(false);
      setActiveCall(null);
      showToast(payload.reason || `Call ${payload.state}`);
      refreshAllData();
    });

    socket.on('webrtc:offer', async (payload: { sdp: RTCSessionDescriptionInit }) => {
      await engine.handleOffer(payload.sdp);
    });
    socket.on('webrtc:answer', async (payload: { sdp: RTCSessionDescriptionInit }) => {
      await engine.handleAnswer(payload.sdp);
    });
    socket.on('webrtc:ice-candidate', async (payload: { candidate: RTCIceCandidateInit }) => {
      await engine.handleIceCandidate(payload.candidate);
    });

    socket.on(
      'recording:consent-notify',
      (payload: { isRecording: boolean; fromVmnId: string }) => {
        setActiveCall((prev) =>
          prev ? { ...prev, peerIsRecording: payload.isRecording } : null
        );
        showToast(
          payload.isRecording
            ? `${payload.fromVmnId} started local call recording`
            : `${payload.fromVmnId} stopped call recording`
        );
      }
    );

    socket.on(
      'transcription:consent-notify',
      (payload: { active: boolean; fromVmnId: string }) => {
        setActiveCall((prev) =>
          prev ? { ...prev, peerIsTranscribing: payload.active } : null
        );
        showToast(
          payload.active
            ? `${payload.fromVmnId} started live call transcription`
            : `${payload.fromVmnId} stopped live call transcription`
        );
      }
    );

    socket.on('message:receive', async (payload: { message: MessageItem }) => {
      const msg = payload.message;
      const currentUser = userRef.current;
      await saveLocalMessage(msg);
      const isViewingSender = activeChatPeerRef.current === msg.senderVmnId;
      socket.emit('message:ack', {
        messageIds: [msg.messageId],
        status: isViewingSender ? 'read' : 'delivered',
        peerVmnId: msg.senderVmnId,
      });

      const notif: InAppNotification = {
        id: `notif-${msg.messageId}`,
        kind: 'message',
        title: `Message from ${msg.senderVmnId}`,
        body: currentUser?.privacyPreferences.showMessagePreviewInNotifications
          ? msg.encryptedPayload.slice(0, 80)
          : 'New message',
        createdAt: new Date().toISOString(),
        read: false,
        peerVmnId: msg.senderVmnId,
      };
      await saveNotification(notif);
      setNotifications((prev) => [notif, ...prev]);

      if (currentUser?.notificationPreferences.messagesEnabled && !currentUser.notificationPreferences.doNotDisturb) {
        if (currentUser.notificationPreferences.soundEnabled) {
          playMessageChime(currentUser.notificationPreferences.vibrationEnabled);
        }
        showForegroundNotification(notif.title, notif.body, msg.conversationId);
      }

      if (
        msg.senderVmnId === activeChatPeerRef.current ||
        msg.recipientVmnId === activeChatPeerRef.current
      ) {
        setChatMessages((prev) =>
          prev.some((m) => m.messageId === msg.messageId) ? prev : [...prev, msg]
        );
      }
      refreshAllData();
    });

    socket.on('message:sync', async (payload: { messages: MessageItem[] }) => {
      const ackByPeer = new Map<string, string[]>();
      const openPeer = activeChatPeerRef.current;
      const matchingOpen: MessageItem[] = [];

      for (const m of payload.messages) {
        await saveLocalMessage(m);
        if (m.senderVmnId !== currentVmnId) {
          const arr = ackByPeer.get(m.senderVmnId) || [];
          arr.push(m.messageId);
          ackByPeer.set(m.senderVmnId, arr);
        }
        if (openPeer && (m.senderVmnId === openPeer || m.recipientVmnId === openPeer)) {
          matchingOpen.push(m);
        }
      }

      for (const [peerId, ids] of ackByPeer.entries()) {
        socket.emit('message:ack', {
          messageIds: ids,
          status: peerId === openPeer ? 'read' : 'delivered',
          peerVmnId: peerId,
        });
      }

      if (matchingOpen.length > 0) {
        setChatMessages((prev) => {
          const existingIds = new Set(prev.map((x) => x.messageId));
          const added = matchingOpen.filter((x) => !existingIds.has(x.messageId));
          return added.length > 0 ? [...prev, ...added] : prev;
        });
      }
      refreshAllData();
    });

    socket.on(
      'message:status',
      async (payload: { messageIds: string[]; status: 'delivered' | 'read' }) => {
        for (const id of payload.messageIds) {
          await updateLocalMessageStatus(id, payload.status);
        }
        setChatMessages((prev) =>
          prev.map((m) =>
            payload.messageIds.includes(m.messageId) ? { ...m, status: payload.status } : m
          )
        );
      }
    );

    socket.on('chat:typing', (payload: { fromVmnId: string; isTyping: boolean }) => {
      if (!payload?.fromVmnId) return;
      setTypingPeers((prev) => ({ ...prev, [payload.fromVmnId]: Boolean(payload.isTyping) }));
    });

    socket.on(
      'message:reaction',
      (payload: { messageId: string; reactions: Array<{ emoji: string; byVmnId: string }> }) => {
        if (!payload?.messageId) return;
        setChatMessages((prev) =>
          prev.map((m) =>
            m.messageId === payload.messageId ? { ...m, reactions: payload.reactions } : m
          )
        );
      }
    );

    socket.on(
      'message:edited',
      async (payload: { messageId: string; encryptedPayload: string; editedAt: string }) => {
        if (!payload?.messageId) return;
        await patchLocalMessage(payload.messageId, {
          encryptedPayload: payload.encryptedPayload,
          editedAt: payload.editedAt,
        });
        setChatMessages((prev) =>
          prev.map((m) =>
            m.messageId === payload.messageId
              ? { ...m, encryptedPayload: payload.encryptedPayload, editedAt: payload.editedAt }
              : m
          )
        );
      }
    );

    socket.on(
      'message:deleted',
      async (payload: { messageId: string; deletedForEveryone: boolean; encryptedPayload: string }) => {
        if (!payload?.messageId) return;
        await patchLocalMessage(payload.messageId, {
          deletedForEveryone: true,
          encryptedPayload: payload.encryptedPayload,
          attachment: undefined,
        });
        setChatMessages((prev) =>
          prev.map((m) =>
            m.messageId === payload.messageId
              ? {
                  ...m,
                  deletedForEveryone: true,
                  encryptedPayload: payload.encryptedPayload,
                  attachment: undefined,
                }
              : m
          )
        );
      }
    );

    socket.on(
      'message:pinned',
      async (payload: { messageId: string; pinned: boolean }) => {
        if (!payload?.messageId) return;
        await patchLocalMessage(payload.messageId, { pinned: payload.pinned });
        setChatMessages((prev) =>
          prev.map((m) =>
            m.messageId === payload.messageId ? { ...m, pinned: payload.pinned } : m
          )
        );
      }
    );

    return () => {
      stopRingtone();
      engine.cleanup();
      disconnectSocket();
    };
  }, [currentVmnId, refreshAllData, showToast, syncOfflineQueue]);

  // Fallback sync when online but Socket.IO is waking up (e.g. Render cold start)
  useEffect(() => {
    if (!currentVmnId || socketConnected || !networkOnline) return;
    const id = window.setInterval(() => {
      void refreshAllData();
      const openPeer = activeChatPeerRef.current;
      if (openPeer && userRef.current) {
        const convId = canonicalConvId(userRef.current.vmnId, openPeer);
        apiRequest<{ messages: MessageItem[] }>(`/api/messages/conversations/${openPeer}`)
          .then(async (remote) => {
            for (const m of remote.messages) {
              await saveLocalMessage(m);
            }
            setChatMessages(await getConversationMessages(convId));
          })
          .catch(() => undefined);
      }
    }, 6000);
    return () => window.clearInterval(id);
  }, [currentVmnId, socketConnected, networkOnline, refreshAllData]);

  // Open conversation messages (offline-first from IndexedDB + backend sync)
  useEffect(() => {
    if (!user || !activeChatPeer) return;
    const convId = canonicalConvId(user.vmnId, activeChatPeer);
    (async () => {
      const local = await getConversationMessages(convId);
      setChatMessages(local);
      if (navigator.onLine) {
        try {
          const remote = await apiRequest<{ messages: MessageItem[] }>(
            `/api/messages/conversations/${activeChatPeer}`
          );
          for (const m of remote.messages) {
            await saveLocalMessage(m);
          }
          const unreadIds = remote.messages
            .filter((m) => m.recipientVmnId === currentVmnId && m.status !== 'read')
            .map((m) => m.messageId);
          if (unreadIds.length > 0) {
            void apiRequest('/api/messages/ack', {
              method: 'POST',
              body: JSON.stringify({ messageIds: unreadIds, status: 'read' }),
            }).catch(() => undefined);
            getSocket()?.emit('message:ack', {
              messageIds: unreadIds,
              status: 'read',
              peerVmnId: activeChatPeer,
            });
            setConversations((prev) =>
              prev.map((c) => (c.peerVmnId === activeChatPeer ? { ...c, unreadCount: 0 } : c))
            );
          }
          const merged = await getConversationMessages(convId);
          setChatMessages(merged);
        } catch {
          // Offline fallback already displayed
        }
      }
    })();
  }, [user, activeChatPeer]);

  const handleStartCall = (targetVmnId: string, type: 'audio' | 'video') => {
    const socket = getSocket();
    if (!socket || !socket.connected) {
      showToast('Signaling offline. Use Nearby Wi-Fi Direct / Bluetooth on Android.');
      return;
    }

    socket.emit(
      'call:initiate',
      { calleeVmnId: targetVmnId, type },
      (ack: { ok: boolean; callId?: string; error?: string }) => {
        if (!ack.ok || !ack.callId) {
          showToast(ack.error || 'Could not initiate call');
          return;
        }
        setActiveCall({
          callId: ack.callId,
          peerVmnId: targetVmnId,
          peerName: targetVmnId,
          type,
          direction: 'outgoing',
          state: 'ringing',
          isRecording: false,
          peerIsRecording: false,
        });
        setCallMinimized(false);

        if (featureFlags.enableAiVoicemail) {
          if (voicemailTimerRef.current) {
            window.clearTimeout(voicemailTimerRef.current);
          }
          const callIdForVm = ack.callId;
          voicemailTimerRef.current = window.setTimeout(async () => {
            voicemailTimerRef.current = null;
            const cur = activeCallRef.current;
            if (!cur || cur.callId !== callIdForVm || cur.state !== 'ringing') {
              return;
            }
            try {
              const session = await requestVoicemailFallback(callIdForVm);
              socket.emit('call:voicemail:start', { callId: callIdForVm });
              webrtcRef.current?.cleanup();
              const vmConn = await connectToOpenRingVoicemail(
                session,
                (vmRemote) => setRemoteStream(vmRemote),
                (vmLocal) => setLocalStream(vmLocal)
              );
              voicemailCleanupRef.current = vmConn.cleanup;
              setActiveCall((prev) =>
                prev && prev.callId === callIdForVm
                  ? {
                      ...prev,
                      peerName: `${prev.peerName} · AI Voicemail`,
                      type: 'audio',
                      state: 'connected',
                      connectedAt: Date.now(),
                    }
                  : prev
              );
              showToast('No answer — connected to AI Voicemail Receptionist');
            } catch (err) {
              showToast(
                err instanceof Error ? err.message : 'AI Voicemail unavailable'
              );
            }
          }, 15_000);
        }
      }
    );
  };

  const handleAcceptCall = async () => {
    if (!activeCall || !webrtcRef.current) return;
    stopRingtone();
    try {
      await webrtcRef.current.start(activeCall.callId, activeCall.peerVmnId, activeCall.type, false);
      getSocket()?.emit('call:accept', { callId: activeCall.callId });
      setCallMinimized(false);
      setActiveCall((prev) => (prev ? { ...prev, state: 'connecting' } : null));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Microphone/Camera permission denied');
      getSocket()?.emit('call:reject', { callId: activeCall.callId, reason: 'Media permission unavailable' });
      setActiveCall(null);
    }
  };

  const handleRejectCall = () => {
    if (!activeCall) return;
    stopRingtone();
    getSocket()?.emit('call:reject', { callId: activeCall.callId, reason: 'Declined' });
    setActiveCall(null);
  };

  const handleEndCall = async () => {
    if (!activeCall) return;
    stopRingtone();
    if (voicemailTimerRef.current) {
      window.clearTimeout(voicemailTimerRef.current);
      voicemailTimerRef.current = null;
    }
    if (voicemailCleanupRef.current) {
      voicemailCleanupRef.current();
      voicemailCleanupRef.current = null;
    }
    if (activeCall.isRecording) {
      await handleToggleRecording();
    }
    getSocket()?.emit('call:end', { callId: activeCall.callId, reason: 'Hangup' });
    webrtcRef.current?.cleanup();
    setLocalStream(null);
    setRemoteStream(null);
    setCallMinimized(false);
    setActiveCall(null);
  };

  const handleToggleHold = (held: boolean) => {
    if (!activeCall) return;
    webrtcRef.current?.setHeld(held);
    getSocket()?.emit('call:hold', { callId: activeCall.callId, isHeld: held });
    setActiveCall((prev) => (prev ? { ...prev, isHeld: held } : null));
  };

  const handleToggleTranscription = () => {
    if (!activeCall) return;
    const nextActive = !activeCall.isTranscribing;
    getSocket()?.emit('transcription:consent-notify', {
      callId: activeCall.callId,
      toVmnId: activeCall.peerVmnId,
      active: nextActive,
    });

    if (nextActive) {
      const transcriber = new LocalCallTranscriber();
      const started = transcriber.start(
        user?.displayName || user?.vmnId || 'You',
        (seg) => {
          setTranscriptSegments((prev) => [...prev, seg]);
        },
        (errMsg) => showToast(errMsg)
      );
      if (started) {
        transcriberRef.current = transcriber;
      }
      setActiveCall((prev) => (prev ? { ...prev, isTranscribing: true } : null));
      showToast('Transcription started (peer notified)');
    } else {
      transcriberRef.current?.stop();
      transcriberRef.current = null;
      if (transcriptSegmentsRef.current.length > 0) {
        const segs = transcriptSegmentsRef.current;
        void saveMeetingArtifactLocal({
          callId: activeCall.callId,
          notes: '',
          transcriptSegments: segs,
          updatedAt: new Date().toISOString(),
        });
        void apiRequest(`/api/calls/${encodeURIComponent(activeCall.callId)}/notes`, {
          method: 'PUT',
          body: JSON.stringify({ transcriptSegments: segs }),
        }).catch(() => undefined);
      }
      setActiveCall((prev) => (prev ? { ...prev, isTranscribing: false } : null));
    }
  };

  const handleToggleRecording = async () => {
    if (!activeCall || !webrtcRef.current) return;
    if (!activeCall.isRecording) {
      const stream = webrtcRef.current.getCombinedRecordingStream();
      if (!stream) {
        showToast('No active media stream to record');
        return;
      }
      try {
        recorderRef.current.start(stream, activeCall.type);
        const res = await apiRequest<{ recording: { recordingId: string } }>(
          '/api/calls/recording-audit',
          {
            method: 'POST',
            body: JSON.stringify({
              action: 'start',
              callId: activeCall.callId,
              peerVmnId: activeCall.peerVmnId,
              mediaType: activeCall.type,
              platform: isAndroidNative() ? 'android' : 'web',
            }),
          }
        );
        activeRecordingIdRef.current = res.recording.recordingId;
        getSocket()?.emit('recording:consent-notify', {
          callId: activeCall.callId,
          toVmnId: activeCall.peerVmnId,
          isRecording: true,
          mediaType: activeCall.type,
        });
        setActiveCall((prev) => (prev ? { ...prev, isRecording: true } : null));
      } catch (err) {
        showToast((err as Error).message);
      }
    } else {
      try {
        const result = await recorderRef.current.stop();
        const recordingId = activeRecordingIdRef.current || `REC-${crypto.randomUUID()}`;
        await saveRecordingMeta({
          recordingId,
          callId: activeCall.callId,
          peerVmnId: activeCall.peerVmnId,
          mediaType: activeCall.type,
          durationSeconds: result.durationSeconds,
          fileSizeBytes: result.fileSizeBytes,
          mimeType: result.mimeType,
          createdAt: new Date().toISOString(),
          blob: result.blob,
        });
        await apiRequest('/api/calls/recording-audit', {
          method: 'POST',
          body: JSON.stringify({
            action: 'stop',
            recordingId,
            callId: activeCall.callId,
            peerVmnId: activeCall.peerVmnId,
            durationSeconds: result.durationSeconds,
            fileSizeBytes: result.fileSizeBytes,
          }),
        });
        getSocket()?.emit('recording:consent-notify', {
          callId: activeCall.callId,
          toVmnId: activeCall.peerVmnId,
          isRecording: false,
          mediaType: activeCall.type,
        });
        activeRecordingIdRef.current = null;
        setActiveCall((prev) => (prev ? { ...prev, isRecording: false } : null));
        setRecordings(await getLocalRecordings());
        showToast('Recording saved locally');
      } catch (err) {
        showToast((err as Error).message);
      }
    }
  };

  const handleSendMessage = async (opts: {
    text: string;
    messageType?: MessageItem['messageType'];
    attachment?: MessageAttachment;
    replyTo?: MessageReplyTo;
    forwardedFrom?: string;
    targetPeerVmnId?: string;
  }) => {
    const peer = opts.targetPeerVmnId || activeChatPeer;
    if (!user || !peer || !opts.text.trim()) return;

    const btAddress = bluetoothService.getConnectedAddressForVmnId(peer);
    const useBluetoothDirect = Boolean(btAddress) && (!navigator.onLine || !socketConnected);

    const msg: MessageItem = {
      messageId: `MSG-${crypto.randomUUID()}`,
      conversationId: canonicalConvId(user.vmnId, peer),
      senderVmnId: user.vmnId,
      recipientVmnId: peer,
      messageType: opts.messageType || 'text',
      encryptedPayload: opts.text.trim(),
      attachment: opts.attachment,
      replyTo: opts.replyTo,
      forwardedFrom: opts.forwardedFrom,
      status: (navigator.onLine && socketConnected) || useBluetoothDirect ? 'sending' : 'queued',
      transport: useBluetoothDirect ? 'bluetooth' : 'internet',
      retryCount: 0,
      clientCreatedAt: new Date().toISOString(),
    };

    await saveLocalMessage(msg);
    if (peer === activeChatPeer) {
      setChatMessages((prev) => [...prev, msg]);
    }

    if (useBluetoothDirect && btAddress) {
      try {
        const res = await bluetoothService.sendEncryptedMessage(
          btAddress,
          msg.messageId,
          opts.text.trim()
        );
        const finalStatus: MessageItem['status'] = res.delivered ? 'delivered' : 'queued';
        await updateLocalMessageStatus(msg.messageId, finalStatus);
        if (peer === activeChatPeer) {
          setChatMessages((prev) =>
            prev.map((m) => (m.messageId === msg.messageId ? { ...m, status: finalStatus } : m))
          );
        }
        setQueuedCount((await getQueuedMessages(user.vmnId)).length);
        if (!res.delivered) {
          showToast('Bluetooth ACK not received; message queued for retry/sync');
        }
      } catch {
        await updateLocalMessageStatus(msg.messageId, 'queued');
        setQueuedCount((await getQueuedMessages(user.vmnId)).length);
        showToast('Bluetooth send interrupted; queued locally for sync');
      }
      return;
    }

    const socket = getSocket();
    if (navigator.onLine && socket && socket.connected) {
      socket.emit(
        'message:send',
        {
          messageId: msg.messageId,
          recipientVmnId: msg.recipientVmnId,
          messageType: msg.messageType,
          encryptedPayload: msg.encryptedPayload,
          attachment: msg.attachment,
          replyTo: msg.replyTo,
          forwardedFrom: msg.forwardedFrom,
          clientCreatedAt: msg.clientCreatedAt,
        },
        async (ack: { ok: boolean; status?: MessageItem['status'] }) => {
          const finalStatus = ack?.ok ? ack.status || 'sent' : 'queued';
          await updateLocalMessageStatus(msg.messageId, finalStatus);
          if (peer === activeChatPeer) {
            setChatMessages((prev) =>
              prev.map((m) => (m.messageId === msg.messageId ? { ...m, status: finalStatus } : m))
            );
          }
          setQueuedCount((await getQueuedMessages(user.vmnId)).length);
        }
      );
    } else if (navigator.onLine) {
      // HTTP fallback when internet is online even if Socket.IO is reconnecting
      try {
        await apiRequest('/api/messages/send', {
          method: 'POST',
          body: JSON.stringify({
            messageId: msg.messageId,
            recipientVmnId: msg.recipientVmnId,
            messageType: msg.messageType,
            encryptedPayload: msg.encryptedPayload,
            attachment: msg.attachment,
            replyTo: msg.replyTo,
            forwardedFrom: msg.forwardedFrom,
            transport: 'internet',
            clientCreatedAt: msg.clientCreatedAt,
          }),
        });
        await updateLocalMessageStatus(msg.messageId, 'sent');
        if (peer === activeChatPeer) {
          setChatMessages((prev) =>
            prev.map((m) => (m.messageId === msg.messageId ? { ...m, status: 'sent' } : m))
          );
        }
        setQueuedCount((await getQueuedMessages(user.vmnId)).length);
      } catch {
        await updateLocalMessageStatus(msg.messageId, 'queued');
        setQueuedCount((await getQueuedMessages(user.vmnId)).length);
        showToast('Network unavailable: message queued locally for automatic sync');
      }
    } else {
      await updateLocalMessageStatus(msg.messageId, 'queued');
      setQueuedCount((await getQueuedMessages(user.vmnId)).length);
      showToast('Offline: message queued locally for automatic sync');
    }
  };

  // Auto-record when call connects (when peer lifts the call) if enabled in Settings
  useEffect(() => {
    if (
      activeCall &&
      activeCall.state === 'connected' &&
      autoRecordCalls &&
      !activeCall.isRecording &&
      autoRecordTriggeredForCallRef.current !== activeCall.callId
    ) {
      autoRecordTriggeredForCallRef.current = activeCall.callId;
      handleToggleRecording();
    }
  });

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore
    }
    clearTokens();
    disconnectSocket();
    sessionVersion.current++;
    setActiveTab('home');
    setActiveChatPeer('');
    setChatMessages([]);
    setMessageDraft('');
    setTypingPeers({});
    setNewContactTarget('');
    setSelectedCallDetails(null);
    setActiveCall(null);
    setWaitingCall(null);
    setLocalStream(null);
    setRemoteStream(null);
    setContacts([]);
    setCalls([]);
    setConversations([]);
    setUsage(null);
    setQueuedCount(0);
    setSessions([]);
    setNotifications([]);
    setRecordings([]);
    setToast('');
    setSocketConnected(false);
    setUser(null);
  };

  if (booting) {
    return (
      <Theme theme={vmnMidnightTheme} mode={theme}>
        <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
          Loading AirDial...
        </div>
      </Theme>
    );
  }

  if (!user) {
    return (
      <Theme theme={vmnMidnightTheme} mode={theme}>
        <AuthScreen
          onAuthenticated={(u) => {
            setUser(u);
            refreshAllData();
          }}
        />
      </Theme>
    );
  }

  const unreadNotifs = notifications.filter((n) => !n.read).length;
  const totalRecordingMb =
    recordings.reduce((sum, r) => sum + (r.fileSizeBytes || 0), 0) / (1024 * 1024);

  const pendingInviteCount = contacts.filter(
    (c) => c.status === 'pending' && c.requesterVmnId !== user.vmnId
  ).length;
  const unreadChatCount = conversations.reduce((sum, c) => sum + (Number(c.unreadCount) || 0), 0);

  const navItems: Array<{ id: NavTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'home', label: 'Home', icon: <Home size={17} /> },
    { id: 'contacts', label: 'Contacts', icon: <Users size={17} />, badge: pendingInviteCount || undefined },
    { id: 'dialer', label: 'Dialer', icon: <Phone size={17} /> },
    { id: 'calls', label: 'Calls', icon: <Clock size={17} /> },
    { id: 'messages', label: 'Messages', icon: <MessageSquare size={17} />, badge: unreadChatCount || queuedCount || undefined },
    { id: 'rooms', label: 'Rooms', icon: <Lock size={17} /> },
    { id: 'nearby', label: 'Nearby', icon: <Radio size={17} /> },
    { id: 'recordings', label: 'Recordings', icon: <Disc size={17} /> },
    { id: 'notifications', label: 'Notifications', icon: <Bell size={17} />, badge: unreadNotifs || undefined },
    { id: 'settings', label: 'Settings', icon: <Settings size={17} /> },
    ...(user.role === 'admin'
      ? [{ id: 'admin' as const, label: 'Admin', icon: <Shield size={17} /> }]
      : []),
  ];

  return (
    <Theme theme={vmnMidnightTheme} mode={theme}>
    <div className="vmn-shell">
      <aside className={`vmn-sidebar ${sidebarCollapsed ? 'collapsed' : ''}`}>
        <div className="vmn-brand" style={{ justifyContent: sidebarCollapsed ? 'center' : 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <div className="vmn-brand-badge"><PhoneCall size={20} /></div>
            {!sidebarCollapsed && (
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: 16, letterSpacing: '-0.2px' }}>AirDial</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Personal Mesh Dialer</div>
              </div>
            )}
          </div>
          <button
            type="button"
            className="vmn-icon-btn"
            style={{ width: 28, height: 28, flexShrink: 0 }}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => {
              const next = !sidebarCollapsed;
              setSidebarCollapsed(next);
              localStorage.setItem('vmn_sidebar_collapsed', String(next));
            }}
          >
            {sidebarCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
          </button>
        </div>

        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            title={item.label}
            aria-current={activeTab === item.id ? 'page' : undefined}
            className={`vmn-nav-btn ${activeTab === item.id ? 'active' : ''}`}
            onClick={() => setActiveTab(item.id)}
          >
            {item.icon}
            {!sidebarCollapsed && <span>{item.label}</span>}
            {item.badge ? <span className="vmn-badge">{item.badge}</span> : null}
          </button>
        ))}

        <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div className="vmn-profile-tile" title={`${user.displayName} (${user.vmnId})`}>
            <div className="vmn-avatar-sm">{user.displayName.slice(0, 2).toUpperCase()}</div>
            {!sidebarCollapsed && (
              <div style={{ minWidth: 0, flex: 1 }}>
                <div
                  style={{
                    fontWeight: 700,
                    fontSize: 13,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {user.displayName}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                  {user.vmnId}
                </div>
              </div>
            )}
            <span className={`vmn-dot ${socketConnected ? 'online' : 'warn'}`} />
          </div>
          <button type="button" className="vmn-nav-btn" title="Sign Out" onClick={handleLogout}>
            <LogOut size={17} />
            {!sidebarCollapsed && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      <div className="vmn-main">
        <header className="vmn-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <strong style={{ textTransform: 'capitalize', fontSize: 16, letterSpacing: '-0.01em' }}>
              {activeTab}
            </strong>
            <VmnStatusPill
              tone={socketConnected && networkOnline ? 'success' : networkOnline ? 'warning' : 'danger'}
              label={socketConnected && networkOnline ? 'Mesh Online' : networkOnline ? 'Reconnecting' : 'Offline'}
            />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="vmn-icon-btn"
              title="Quick Dialer"
              onClick={() => setActiveTab('dialer')}
            >
              <Phone size={16} />
            </button>
            <button
              type="button"
              className="vmn-icon-btn"
              title="Notifications"
              onClick={() => setActiveTab('notifications')}
            >
              <Bell size={16} />
              {unreadNotifs > 0 && (
                <span
                  style={{
                    position: 'absolute',
                    top: -4,
                    right: -4,
                    background: 'var(--danger)',
                    color: '#fff',
                    fontSize: 10,
                    fontWeight: 700,
                    padding: '1px 5px',
                    borderRadius: 999,
                  }}
                >
                  {unreadNotifs}
                </span>
              )}
            </button>
            <button
              type="button"
              className="vmn-icon-btn"
              title="Toggle Light/Dark Theme"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            >
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              title={`${user.displayName} (${user.vmnId})`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                background: 'var(--surface-alt)',
                border: '1px solid var(--border)',
                borderRadius: 999,
                padding: '3px 10px 3px 4px',
                cursor: 'pointer',
              }}
            >
              <VmnAvatar name={user.displayName || user.username} size="sm" online={socketConnected && networkOnline} />
              <span className="vmn-hide-mobile" style={{ fontSize: 12, fontWeight: 600 }}>
                {user.displayName}
              </span>
            </button>
          </div>
        </header>

        {toast && (
          <div role="status" className="vmn-toast"
            style={{
              margin: '10px 20px 0',
              padding: '10px 14px',
              borderRadius: 10,
              background: 'var(--primary)',
              color: '#fff',
              fontSize: 13,
              fontWeight: 500,
            }}
          >
            {toast}
          </div>
        )}

        <main className="vmn-content">
          <AnimatedTabPanel tabKey={activeTab}>
            {activeTab === 'home' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <AuroraBackground className="vmn-home-hero">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
                    <div>
                      <h2 style={{ margin: '0 0 6px', fontSize: 22, fontWeight: 800 }}>
                        Welcome, {user.displayName || user.username}
                      </h2>
                      <p style={{ margin: 0, fontSize: 13, opacity: 0.85 }}>
                        Push notifications &middot; {pushStatus}
                      </p>
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="vmn-btn vmn-btn-primary"
                        onClick={() => setActiveTab('dialer')}
                      >
                        <Phone size={15} /> Open Dialer
                      </button>
                      <button
                        type="button"
                        className="vmn-btn"
                        style={{ background: 'rgba(255,255,255,0.14)', color: '#fff', border: 'none' }}
                        onClick={() => setActiveTab('messages')}
                      >
                        <MessageSquare size={15} /> Open Chats
                      </button>
                    </div>
                  </div>
                </AuroraBackground>

                <div className="vmn-kpi-grid">
                  <SpotlightCard className="vmn-kpi-card" spotlightColor="rgba(59, 130, 246, 0.22)">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                      <div className="vmn-kpi-icon" style={{ background: 'linear-gradient(135deg, #3b82f6, #2563eb)' }}>
                        <Users size={20} />
                      </div>
                      <div>
                        <div style={{ fontSize: 20, fontWeight: 800 }}>
                          {contacts.filter((c) => c.status === 'accepted').length}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Contacts</div>
                      </div>
                    </div>
                  </SpotlightCard>
                  <SpotlightCard className="vmn-kpi-card" spotlightColor="rgba(16, 185, 129, 0.22)">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                      <div className="vmn-kpi-icon" style={{ background: 'linear-gradient(135deg, #10b981, #059669)' }}>
                        <MessageSquare size={20} />
                      </div>
                      <div>
                        <div style={{ fontSize: 20, fontWeight: 800 }}>{conversations.length}</div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Conversations</div>
                      </div>
                    </div>
                  </SpotlightCard>
                  <SpotlightCard className="vmn-kpi-card" spotlightColor="rgba(139, 92, 246, 0.22)">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                      <div className="vmn-kpi-icon" style={{ background: 'linear-gradient(135deg, #8b5cf6, #7c3aed)' }}>
                        <PhoneCall size={20} />
                      </div>
                      <div>
                        <div style={{ fontSize: 20, fontWeight: 800 }}>{calls.length}</div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Total Calls</div>
                      </div>
                    </div>
                  </SpotlightCard>
                  <SpotlightCard className="vmn-kpi-card" spotlightColor="rgba(6, 182, 212, 0.22)">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                      <div className="vmn-kpi-icon" style={{ background: 'linear-gradient(135deg, #06b6d4, #0284c7)' }}>
                        <Radio size={20} />
                      </div>
                      <div>
                        <div style={{ fontSize: 16, fontWeight: 800 }}>
                          {socketConnected && networkOnline ? 'Online' : 'Offline'}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          Queue: {queuedCount} msgs
                        </div>
                      </div>
                    </div>
                  </SpotlightCard>
                </div>

                <div className="vmn-grid-3">
                  <div className="vmn-card">
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Your AirDial ID</div>
                    <div className="vmn-identity" style={{ fontSize: 20, fontWeight: 800, marginTop: 4, fontFamily: 'monospace' }}>
                      {user.vmnId}
                      <button type="button" className="vmn-icon-btn" aria-label="Copy AirDial ID"
                        title="Copy AirDial ID" onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(user.vmnId);
                            showToast('AirDial ID copied');
                          } catch {
                            showToast('Copy unavailable. Select your AirDial ID to copy it manually.');
                          }
                        }}>
                        <Copy size={16} />
                      </button>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                      @{user.username} · Status: {socketConnected && networkOnline && user.availabilityStatus === 'offline' ? 'online' : user.availabilityStatus}
                    </div>
                  </div>

                  <div className="vmn-card">
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Free Calling Allowance</div>
                    {usage ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 8 }}>
                        <RingProgress
                          value={usage.daily.outgoingStarts}
                          max={usage.daily.outgoingStartsLimit}
                          label={`${usage.daily.outgoingStarts} / ${usage.daily.outgoingStartsLimit} calls today`}
                          sublabel={`Monthly: ${usage.monthly.outgoingStarts} / ${usage.monthly.outgoingStartsLimit}`}
                        />
                      </div>
                    ) : (
                      <div style={{ fontSize: 13, marginTop: 4 }}>Loading...</div>
                    )}
                  </div>

                  <div className="vmn-card">
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Connected Minutes &amp; Queue</div>
                    {usage ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 8 }}>
                        <RingProgress
                          value={Math.floor(usage.daily.connectedSeconds / 60)}
                          max={usage.daily.connectedMinutesLimit}
                          label={`${Math.floor(usage.daily.connectedSeconds / 60)} / ${usage.daily.connectedMinutesLimit} min today`}
                          sublabel={`Offline queue: ${queuedCount} · Auto-record: ${autoRecordCalls ? 'ON' : 'OFF'}`}
                          color="var(--success)"
                        />
                      </div>
                    ) : (
                      <div style={{ fontSize: 13, marginTop: 4 }}>{queuedCount} queued messages</div>
                    )}
                  </div>
                </div>

                <section className="vmn-card">
                  <h3 style={{ marginTop: 0, fontSize: 15 }}>Call Activity (Last 7 Days)</h3>
                  <CallActivityBarChart calls={calls} />
                </section>

                <div className="vmn-grid-2">
                  <div className="vmn-card">
                    <h3 style={{ marginTop: 0, fontSize: 15 }}>Accepted Contacts</h3>
                    {contacts.filter((c) => c.status === 'accepted').length === 0 ? (
                      <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                        Add someone by AirDial ID to call or message them.
                        <button type="button" className="vmn-btn vmn-empty-action" onClick={() => setActiveTab('contacts')}>Open contacts</button>
                      </p>
                    ) : (
                      contacts
                        .filter((c) => c.status === 'accepted' && c.peer)
                        .map((c) => (
                          <div
                            key={c.contactVmnId}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              padding: '8px 0',
                              borderBottom: '1px solid var(--border)',
                            }}
                          >
                            <div>
                              <div style={{ fontWeight: 600, fontSize: 14 }}>{c.peer?.displayName}</div>
                              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                                {c.contactVmnId} · {c.peer?.availabilityStatus}
                              </div>
                            </div>
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button
                                type="button"
                                className="vmn-btn vmn-btn-success"
                                onClick={() => handleStartCall(c.contactVmnId, 'audio')}
                              >
                                <Phone size={14} />
                              </button>
                              <button
                                type="button"
                                className="vmn-btn vmn-btn-primary"
                                onClick={() => handleStartCall(c.contactVmnId, 'video')}
                              >
                                <Video size={14} />
                              </button>
                              <button
                                type="button"
                                className="vmn-btn"
                                onClick={() => {
                                  setActiveChatPeer(c.contactVmnId);
                                  setActiveTab('messages');
                                }}
                              >
                                <MessageSquare size={14} />
                              </button>
                            </div>
                          </div>
                        ))
                    )}
                  </div>

                  <div className="vmn-card">
                    <h3 style={{ marginTop: 0, fontSize: 15 }}>Recent Calls</h3>
                    {calls.length === 0 ? (
                      <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>Your call history will appear here.
                        <button type="button" className="vmn-btn vmn-empty-action" onClick={() => setActiveTab('dialer')}>Open dialer</button></p>
                    ) : (
                      calls.slice(0, 6).map((c) => (
                        <div
                          key={c.callId}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            padding: '8px 0',
                            borderBottom: '1px solid var(--border)',
                            fontSize: 13,
                          }}
                        >
                          <div>
                            <strong>{c.callerVmnId === user.vmnId ? `To ${c.calleeVmnId}` : `From ${c.callerVmnId}`}</strong>
                            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                              {c.type} · {c.state} · {c.durationSeconds}s
                            </div>
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                            {new Date(c.initiatedAt).toLocaleTimeString()}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'dialer' && (
              <DialerView
                contacts={contacts}
                recentCalls={calls}
                onStartCall={handleStartCall}
                onOpenChat={(vmnId) => {
                  setActiveChatPeer(vmnId);
                  setActiveTab('messages');
                }}
              />
            )}

            {activeTab === 'contacts' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <UserSearchPanel
                  currentUsername={user.username}
                  flags={featureFlags}
                  onContactAdded={refreshAllData}
                  onToast={showToast}
                />
                <div className="vmn-card">
                  <h2 style={{ marginTop: 0, fontSize: 17 }}>Add AirDial Contact</h2>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      className="vmn-input"
                      placeholder="Enter AIR-XXXX-XXXX or username"
                      value={newContactTarget}
                      onChange={(e) => setNewContactTarget(e.target.value)}
                    />
                    <button
                      type="button"
                      className="vmn-btn vmn-btn-primary"
                      onClick={async () => {
                        if (!newContactTarget.trim()) return;
                        try {
                          await apiRequest('/api/contacts/request', {
                            method: 'POST',
                            body: JSON.stringify({ target: newContactTarget.trim() }),
                          });
                          setNewContactTarget('');
                          showToast('Contact request sent');
                          refreshAllData();
                        } catch (err) {
                          showToast((err as Error).message);
                        }
                      }}
                    >
                      <UserPlus size={15} /> Send Request
                    </button>
                  </div>
                </div>

                <div className="vmn-card">
                  <h3 style={{ marginTop: 0, fontSize: 15 }}>Contacts &amp; Requests</h3>
                  {contacts.length === 0 ? (
                    <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>No contacts yet.</p>
                  ) : (
                    contacts.map((c) => (
                      <div
                        key={c.contactVmnId}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '10px 0',
                          borderBottom: '1px solid var(--border)',
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 600 }}>
                            {c.peer?.displayName || c.contactVmnId} ({c.status})
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            {c.contactVmnId}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          {c.status === 'pending' && c.requesterVmnId !== user.vmnId && (
                            <>
                              <button
                                type="button"
                                className="vmn-btn vmn-btn-success"
                                onClick={async () => {
                                  await apiRequest(`/api/contacts/${c.contactVmnId}/respond`, {
                                    method: 'POST',
                                    body: JSON.stringify({ action: 'accept' }),
                                  });
                                  refreshAllData();
                                }}
                              >
                                Accept
                              </button>
                              <button
                                type="button"
                                className="vmn-btn vmn-btn-danger"
                                onClick={async () => {
                                  await apiRequest(`/api/contacts/${c.contactVmnId}/respond`, {
                                    method: 'POST',
                                    body: JSON.stringify({ action: 'reject' }),
                                  });
                                  refreshAllData();
                                }}
                              >
                                Reject
                              </button>
                            </>
                          )}
                          {c.status === 'accepted' && (
                            <>
                              <button
                                type="button"
                                className="vmn-btn"
                                onClick={() => handleStartCall(c.contactVmnId, 'audio')}
                              >
                                <PhoneCall size={14} />
                              </button>
                              <button
                                type="button"
                                className="vmn-btn"
                                onClick={() => {
                                  setActiveChatPeer(c.contactVmnId);
                                  setActiveTab('messages');
                                }}
                              >
                                <MessageSquare size={14} />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {activeTab === 'calls' && (
              <div className="vmn-card">
                <h2 style={{ marginTop: 0, fontSize: 17 }}>Call History</h2>
                {calls.length === 0 ? (
                  <VmnEmptyState
                    title="No call history yet"
                    description="Start an audio or video call from Contacts or Dialer to see call history, transcripts, and notes here."
                    icon={<Clock size={24} />}
                    actionLabel="Open Dialer"
                    onAction={() => setActiveTab('dialer')}
                  />
                ) : (
                  calls.map((c) => {
                    const peer = c.callerVmnId === user.vmnId ? c.calleeVmnId : c.callerVmnId;
                    return (
                      <div
                        key={c.callId}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '10px 0',
                          borderBottom: '1px solid var(--border)',
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 600 }}>
                            {c.callerVmnId === user.vmnId ? 'Outgoing' : 'Incoming'} {c.type} · {peer}
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            State: {c.state} · Duration: {c.durationSeconds}s · Transport: {c.transport}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button
                            type="button"
                            className="vmn-btn"
                            onClick={() => setSelectedCallDetails(c)}
                          >
                            Details
                          </button>
                          <button
                            type="button"
                            className="vmn-btn"
                            onClick={() => handleStartCall(peer, c.type)}
                          >
                            Call Back
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {activeTab === 'messages' && (
              <ChatPanel
                myVmnId={user.vmnId}
                conversations={conversations}
                contacts={contacts}
                activeChatPeer={activeChatPeer}
                peerTyping={Boolean(typingPeers[activeChatPeer])}
                messages={chatMessages}
                onSelectPeer={setActiveChatPeer}
                onStartCall={handleStartCall}
                onTyping={(isTyping) => {
                  if (activeChatPeer) {
                    getSocket()?.emit('chat:typing', { toVmnId: activeChatPeer, isTyping });
                  }
                }}
                onReact={(messageId, emoji) => {
                  if (activeChatPeer) {
                    getSocket()?.emit('message:react', {
                      messageId,
                      emoji,
                      peerVmnId: activeChatPeer,
                    });
                  }
                }}
                onEditMessage={(messageId, newText) => {
                  if (activeChatPeer) {
                    getSocket()?.emit('message:edit', {
                      messageId,
                      newText,
                      peerVmnId: activeChatPeer,
                    });
                  }
                }}
                onDeleteMessage={(messageId) => {
                  if (activeChatPeer) {
                    getSocket()?.emit('message:delete', {
                      messageId,
                      peerVmnId: activeChatPeer,
                    });
                  }
                }}
                onPinMessage={(messageId, pinned) => {
                  if (activeChatPeer) {
                    getSocket()?.emit('message:pin', {
                      messageId,
                      pinned,
                      peerVmnId: activeChatPeer,
                    });
                  }
                }}
                onSendMessage={handleSendMessage}
                onJoinMeetRoom={(roomId, roomKey) => {
                  setPendingRoomInvite({ roomId, roomKey, autoJoin: true });
                  setActiveTab('rooms');
                }}
                onNotify={showToast}
              />
            )}

            {activeTab === 'rooms' && (
              <GroupRoomsPanel
                myVmnId={user.vmnId}
                onToast={showToast}
                initialRoomId={pendingRoomInvite?.roomId}
                initialRoomKey={pendingRoomInvite?.roomKey}
                autoJoin={pendingRoomInvite?.autoJoin}
                onAutoJoinHandled={() =>
                  setPendingRoomInvite((p) => (p ? { ...p, autoJoin: false } : null))
                }
                contacts={contacts
                  .filter((c) => c.status === 'accepted')
                  .map((c) => ({
                    contactVmnId: c.contactVmnId,
                    displayName: c.nickname || c.peer?.displayName || c.contactVmnId,
                  }))}
                onSendInAppInvite={(targetVmnId, inviteText) => {
                  void handleSendMessage({ text: inviteText, targetPeerVmnId: targetVmnId });
                  showToast(`Meet invite sent to ${targetVmnId}`);
                }}
                onMeetingEnded={(call) => {
                  setCalls((prev) => [call, ...prev.filter((c) => c.callId !== call.callId)]);
                  setSelectedCallDetails(call);
                }}
              />
            )}

            {activeTab === 'nearby' && (
              <BluetoothDevicesPanel
                currentUser={
                  user
                    ? {
                        vmnId: user.vmnId,
                        username: user.username,
                        displayName: user.displayName,
                      }
                    : null
                }
                wifiStatus={wifiStatus}
                wifiPeers={nearbyPeers.filter((p) => p.transport === 'wifi-direct')}
                onDiscoverWifiPeers={async () => {
                  const res = await wifiDirectBridge.discoverPeers();
                  setNearbyPeers(res.peers);
                  setNearbyLog((l) => [`Wi-Fi Direct discovered ${res.peers.length} peers`, ...l]);
                }}
                onOpenBluetoothChat={(peerVmnId) => {
                  setActiveChatPeer(peerVmnId);
                  setActiveTab('messages');
                }}
                onToast={showToast}
              />
            )}

            {activeTab === 'recordings' && (
              <div className="vmn-card">
                <h2 style={{ marginTop: 0, fontSize: 17 }}>Local Call Recordings</h2>
                <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                  Consent-based local recordings only (₹0 — never uploaded to cloud). Total local usage:{' '}
                  <strong>{totalRecordingMb.toFixed(2)} MB</strong>
                  {totalRecordingMb > 500 && ' (Warning: exceeds 500 MB threshold)'}
                </p>
                {recordings.length === 0 ? (
                  <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>No local recordings saved.</p>
                ) : (
                  recordings.map((r) => {
                    const url = r.blob ? URL.createObjectURL(r.blob) : '';
                    return (
                      <div
                        key={r.recordingId}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '10px 0',
                          borderBottom: '1px solid var(--border)',
                          gap: 10,
                          flexWrap: 'wrap',
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 600 }}>
                            {r.mediaType.toUpperCase()} with {r.peerVmnId}
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            {r.durationSeconds}s · {(r.fileSizeBytes / 1024).toFixed(1)} KB ·{' '}
                            {new Date(r.createdAt).toLocaleString()}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                          {url && (
                            <>
                              <audio controls src={url} style={{ height: 32 }} />
                              <a className="vmn-btn" href={url} download={`${r.recordingId}.webm`}>
                                Download
                              </a>
                            </>
                          )}
                          <button
                            type="button"
                            className="vmn-btn vmn-btn-danger"
                            onClick={async () => {
                              await deleteLocalRecording(r.recordingId);
                              setRecordings(await getLocalRecordings());
                            }}
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {activeTab === 'notifications' && (
              <div className="vmn-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                  <h2 style={{ margin: 0, fontSize: 17 }}>Notifications</h2>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="vmn-btn vmn-btn-primary"
                      onClick={async () => {
                        const res = await registerWebPush();
                        setPushStatus(
                          res.subscribed
                            ? 'Web Push Subscribed (VAPID)'
                            : `Permission: ${res.permission}`
                        );
                      }}
                    >
                      Enable Push Notifications
                    </button>
                    <button
                      type="button"
                      className="vmn-btn"
                      onClick={async () => {
                        await markAllNotificationsRead();
                        setNotifications(await getNotifications());
                      }}
                    >
                      Mark All Read
                    </button>
                  </div>
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 10 }}>
                  Push status: {pushStatus}
                </div>
                {notifications.length === 0 ? (
                  <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>No notifications yet.</p>
                ) : (
                  notifications.map((n) => (
                    <div
                      key={n.id}
                      style={{
                        padding: 10,
                        borderRadius: 10,
                        background: n.read ? 'transparent' : 'var(--surface-alt)',
                        borderBottom: '1px solid var(--border)',
                      }}
                    >
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{n.title}</div>
                      <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>{n.body}</div>
                    </div>
                  ))
                )}
              </div>
            )}

            {activeTab === 'settings' && (
              <div className="vmn-grid-2">
                <div className="vmn-card">
                  <h3 style={{ marginTop: 0, fontSize: 15 }}>Profile &amp; Preferences</h3>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <label style={{ fontSize: 12 }}>
                      Display Name
                      <input
                        className="vmn-input"
                        value={user.displayName}
                        onChange={(e) => setUser({ ...user, displayName: e.target.value })}
                      />
                    </label>
                    <label style={{ fontSize: 12 }}>
                      Bio
                      <input
                        className="vmn-input"
                        value={user.bio}
                        onChange={(e) => setUser({ ...user, bio: e.target.value })}
                      />
                    </label>
                    <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={user.notificationPreferences.soundEnabled}
                        onChange={(e) =>
                          setUser({
                            ...user,
                            notificationPreferences: {
                              ...user.notificationPreferences,
                              soundEnabled: e.target.checked,
                            },
                          })
                        }
                      />
                      Enable Ringtones &amp; Message Sounds
                    </label>
                    <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={user.notificationPreferences.doNotDisturb}
                        onChange={(e) =>
                          setUser({
                            ...user,
                            notificationPreferences: {
                              ...user.notificationPreferences,
                              doNotDisturb: e.target.checked,
                            },
                          })
                        }
                      />
                      Do Not Disturb
                    </label>
                    <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={autoRecordCalls}
                        onChange={(e) => {
                          setAutoRecordCalls(e.target.checked);
                          localStorage.setItem('vmn_auto_record', String(e.target.checked));
                        }}
                      />
                      Auto-record calls locally when answered (notifies peer)
                    </label>

                    <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <strong style={{ fontSize: 13 }}>Custom Ringtones &amp; Notification Songs</strong>
                      {(
                        [
                          { slot: 'call' as SoundSlot, label: 'Call Ringtone' },
                          { slot: 'message' as SoundSlot, label: 'Message Sound' },
                          { slot: 'invite' as SoundSlot, label: 'Invitation / Alert Sound' },
                        ] as const
                      ).map((item) => {
                        const saved = getCustomSound(item.slot);
                        return (
                          <div
                            key={item.slot}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: 8,
                              flexWrap: 'wrap',
                              fontSize: 12,
                            }}
                          >
                            <div>
                              <strong>{item.label}:</strong>{' '}
                              <span style={{ color: 'var(--text-muted)' }}>
                                {saved ? saved.name : 'Default Built-in Tone'}
                              </span>
                            </div>
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              <label className="vmn-btn vmn-btn-ghost" style={{ padding: '4px 10px', fontSize: 12 }}>
                                Upload Song
                                <input
                                  type="file"
                                  accept="audio/*"
                                  style={{ display: 'none' }}
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    e.target.value = '';
                                    if (!file) return;
                                    if (file.size > 1.5 * 1024 * 1024) {
                                      showToast('Audio file must be under 1.5 MB');
                                      return;
                                    }
                                    const reader = new FileReader();
                                    reader.onload = () => {
                                      setCustomSound(item.slot, String(reader.result || ''), file.name);
                                      setSoundVersion((v) => v + 1);
                                      showToast(`Custom ${item.label} saved`);
                                    };
                                    reader.readAsDataURL(file);
                                  }}
                                />
                              </label>
                              <button
                                type="button"
                                className="vmn-btn vmn-btn-ghost"
                                style={{ padding: '4px 10px', fontSize: 12 }}
                                onClick={() => {
                                  if (item.slot === 'call') {
                                    startRingtone();
                                    setTimeout(() => stopRingtone(), 2500);
                                  } else if (item.slot === 'message') {
                                    playMessageChime(false);
                                  } else {
                                    playInviteAlert(false);
                                  }
                                }}
                              >
                                Test
                              </button>
                              {saved && (
                                <button
                                  type="button"
                                  className="vmn-btn vmn-btn-ghost"
                                  style={{ padding: '4px 10px', fontSize: 12 }}
                                  onClick={() => {
                                    clearCustomSound(item.slot);
                                    setSoundVersion((v) => v + 1);
                                    showToast(`${item.label} reset to default`);
                                  }}
                                >
                                  Reset
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      className="vmn-btn vmn-btn-primary"
                      onClick={async () => {
                        await apiRequest('/api/users/me', {
                          method: 'PATCH',
                          body: JSON.stringify({
                            displayName: user.displayName,
                            bio: user.bio,
                            notificationPreferences: user.notificationPreferences,
                          }),
                        });
                        showToast('Settings saved');
                      }}
                    >
                      Save Settings
                    </button>
                  </div>
                </div>

                <div className="vmn-card">
                  <h3 style={{ marginTop: 0, fontSize: 15 }}>Registered Devices ({sessions.length})</h3>
                  {sessions.map((s) => (
                    <div
                      key={s.deviceId}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '8px 0',
                        borderBottom: '1px solid var(--border)',
                      }}
                    >
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>
                          {s.deviceName} ({s.platform}) {s.isCurrent ? '· Current' : ''}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          Last active: {new Date(s.lastActiveAt).toLocaleString()}
                        </div>
                      </div>
                      {!s.isCurrent && (
                        <button
                          type="button"
                          className="vmn-btn vmn-btn-danger"
                          onClick={async () => {
                            await apiRequest(`/api/auth/sessions/${s.deviceId}`, { method: 'DELETE' });
                            refreshAllData();
                          }}
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeTab === 'admin' && user.role === 'admin' && <AdminPortal />}
          </AnimatedTabPanel>
        </main>
      </div>

      <nav className="vmn-bottom-nav">
        {(['home', 'dialer', 'messages', 'contacts'] as NavTab[]).map((tab) => {
          const item = navItems.find((i) => i.id === tab)!;
          return (
            <button
              key={tab}
              type="button"
              className={`vmn-bottom-btn ${activeTab === tab ? 'active' : ''}`}
              onClick={() => {
                setMobileMenuOpen(false);
                setActiveTab(tab);
              }}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          className={`vmn-bottom-btn ${mobileMenuOpen ? 'active' : ''}`}
          onClick={() => setMobileMenuOpen((o) => !o)}
        >
          <Menu size={17} />
          <span>More</span>
        </button>
      </nav>

      {mobileMenuOpen && (
        <div className="vmn-mobile-drawer" onClick={() => setMobileMenuOpen(false)}>
          <div className="vmn-mobile-sheet" onClick={(e) => e.stopPropagation()}>
            {navItems
              .filter((i) => !['home', 'dialer', 'messages', 'contacts'].includes(i.id))
              .map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`vmn-btn ${activeTab === item.id ? 'vmn-btn-primary' : ''}`}
                  style={{ flexDirection: 'column', padding: '12px 6px', fontSize: 12 }}
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            <button
              type="button"
              className="vmn-btn vmn-btn-danger"
              style={{ flexDirection: 'column', padding: '12px 6px', fontSize: 12 }}
              onClick={() => {
                setMobileMenuOpen(false);
                handleLogout();
              }}
            >
              <LogOut size={17} />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      )}

      {activeCall && (
        <CallOverlay
          call={activeCall}
          localStream={localStream}
          remoteStream={remoteStream}
          minimized={callMinimized}
          onToggleMinimize={() => setCallMinimized((m) => !m)}
          onAccept={handleAcceptCall}
          onReject={handleRejectCall}
          onEnd={handleEndCall}
          onToggleMute={(m) => webrtcRef.current?.setMuted(m)}
          onToggleVideo={(en) => webrtcRef.current?.setVideoEnabled(en)}
          onSwitchCamera={async () => {
            try {
              await webrtcRef.current?.switchCamera();
            } catch (err) {
              showToast(err instanceof Error ? err.message : 'Unable to switch camera');
            }
          }}
          onToggleScreenShare={async () => {
            if (!webrtcRef.current) return false;
            try {
              return await webrtcRef.current.toggleScreenShare();
            } catch (err) {
              showToast(err instanceof Error ? err.message : 'Screen share failed');
              return false;
            }
          }}
          onToggleRecording={handleToggleRecording}
          onToggleHold={handleToggleHold}
          onVideoQualityChange={(preset) => {
            void webrtcRef.current?.setVideoQuality(preset);
          }}
          transcriptSegments={transcriptSegments}
          onToggleTranscription={handleToggleTranscription}
          onSendFileP2P={async (file) => {
            if (!webrtcRef.current) return;
            try {
              await webrtcRef.current.sendFileP2P(file);
              showToast(`Sent P2P file: ${file.name}`);
            } catch (err) {
              showToast(err instanceof Error ? err.message : 'P2P file transfer failed');
            }
          }}
        />
      )}

      {selectedCallDetails && user && (
        <MeetingDetailsModal
          call={selectedCallDetails}
          myVmnId={user.vmnId}
          onClose={() => setSelectedCallDetails(null)}
          onToast={showToast}
        />
      )}

      {waitingCall && (
        <div
          style={{
            position: 'fixed',
            top: 16,
            right: 16,
            zIndex: 85,
            background: '#0f172a',
            color: '#f8fafc',
            border: '1px solid rgba(99, 102, 241, 0.5)',
            borderRadius: 14,
            padding: '12px 14px',
            boxShadow: '0 14px 36px rgba(0,0,0,0.45)',
            maxWidth: 320,
          }}
        >
          <div style={{ fontSize: 11, textTransform: 'uppercase', color: '#94a3b8', fontWeight: 700 }}>
            Call Waiting · {waitingCall.type}
          </div>
          <div style={{ fontSize: 15, fontWeight: 700, marginTop: 2 }}>{waitingCall.peerName}</div>
          <div style={{ fontSize: 12, color: '#cbd5e1', marginBottom: 10 }}>{waitingCall.peerVmnId}</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="vmn-btn vmn-btn-danger"
              style={{ flex: 1, padding: '6px 10px', fontSize: 12 }}
              onClick={() => {
                getSocket()?.emit('call:reject', { callId: waitingCall.callId, reason: 'Busy' });
                setWaitingCall(null);
              }}
            >
              Decline
            </button>
            <button
              type="button"
              className="vmn-btn vmn-btn-primary"
              style={{ flex: 1, padding: '6px 10px', fontSize: 12 }}
              onClick={async () => {
                const next = waitingCall;
                setWaitingCall(null);
                await handleEndCall();
                const incoming: ActiveCallUiState = {
                  callId: next.callId,
                  peerVmnId: next.peerVmnId,
                  peerName: next.peerName,
                  type: next.type,
                  direction: 'incoming',
                  state: 'connecting',
                  isRecording: false,
                  peerIsRecording: false,
                };
                setActiveCall(incoming);
                getSocket()?.emit('call:accept', { callId: next.callId });
                webrtcRef.current
                  ?.start(next.callId, next.peerVmnId, next.type, false)
                  .catch((err) => showToast(err instanceof Error ? err.message : 'Failed to start media'));
              }}
            >
              End & Accept
            </button>
          </div>
        </div>
      )}
    </div>
    </Theme>
  );
}

export default App;

