export type AvailabilityStatus = 'online' | 'away' | 'busy' | 'offline';
export type UserRole = 'user' | 'admin';

export interface PrivacyPreferences {
  showOnlineStatus: boolean;
  showReadReceipts: boolean;
  allowCallsFrom: 'everyone' | 'contacts';
  allowMessagesFrom: 'everyone' | 'contacts';
  showMessagePreviewInNotifications: boolean;
}

export interface NotificationPreferences {
  callsEnabled: boolean;
  messagesEnabled: boolean;
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  ringtone: string;
  messageSound: string;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  doNotDisturb: boolean;
}

export interface VmnUser {
  id: string;
  vmnId: string;
  username: string;
  displayName: string;
  profileImage: string;
  bio: string;
  availabilityStatus: AvailabilityStatus;
  email?: string;
  phoneNumber?: string;
  role: UserRole;
  e2eePublicKey?: string;
  privacyPreferences: PrivacyPreferences;
  notificationPreferences: NotificationPreferences;
  blockedVmnIds: string[];
}

export interface UsageSummary {
  dayKey: string;
  monthKey: string;
  nextDayReset: string;
  nextMonthReset: string;
  daily: {
    outgoingStarts: number;
    outgoingStartsLimit: number;
    connectedSeconds: number;
    connectedMinutesLimit: number;
  };
  monthly: {
    outgoingStarts: number;
    outgoingStartsLimit: number;
    connectedSeconds: number;
    connectedMinutesLimit: number;
  };
  perCallMaxMinutes: {
    audio: number;
    video: number;
  };
  simultaneousCallsLimit: number;
  groupCallsEnabled: boolean;
}

export interface ContactItem {
  id: string;
  contactVmnId: string;
  status: 'pending' | 'accepted' | 'rejected' | 'blocked';
  requesterVmnId: string;
  nickname?: string;
  isFavourite: boolean;
  isMuted: boolean;
  groupName?: string;
  peer: {
    vmnId: string;
    username: string;
    displayName: string;
    profileImage: string;
    bio: string;
    availabilityStatus: AvailabilityStatus;
    e2eePublicKey?: string;
  } | null;
}

export type CallState =
  | 'idle'
  | 'initiating'
  | 'ringing'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'rejected'
  | 'busy'
  | 'missed'
  | 'failed'
  | 'ended';

export interface CallRecordItem {
  callId: string;
  callerVmnId: string;
  calleeVmnId: string;
  type: 'audio' | 'video';
  state: CallState;
  transport: 'internet-webrtc' | 'wifi-direct' | 'bluetooth';
  initiatedAt: string;
  connectedAt?: string;
  endedAt?: string;
  durationSeconds: number;
  iceType: 'direct' | 'turn' | 'unknown';
}

export type MessageStatus =
  | 'pending'
  | 'queued'
  | 'sending'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed';

export interface MessageAttachment {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
}

export interface MessageReplyTo {
  messageId: string;
  senderVmnId: string;
  preview: string;
}

export interface MessageItem {
  messageId: string;
  conversationId: string;
  senderVmnId: string;
  recipientVmnId: string;
  messageType: 'text' | 'e2ee' | 'system' | 'file-meta' | 'attachment' | 'sticker';
  encryptedPayload: string;
  iv?: string;
  attachment?: MessageAttachment;
  replyTo?: MessageReplyTo;
  forwardedFrom?: string;
  reactions?: Array<{ emoji: string; byVmnId: string }>;
  status: MessageStatus;
  transport: 'internet' | 'wifi-direct' | 'bluetooth';
  retryCount: number;
  clientCreatedAt: string;
  deliveredAt?: string;
  readAt?: string;
  editedAt?: string;
  deletedForEveryone?: boolean;
  pinned?: boolean;
}

export interface LocalRecordingItem {
  recordingId: string;
  callId: string;
  peerVmnId: string;
  mediaType: 'audio' | 'video';
  durationSeconds: number;
  fileSizeBytes: number;
  mimeType: string;
  createdAt: string;
  blobUrl?: string;
}

export interface NearbyPeer {
  id: string;
  name: string;
  vmnId?: string;
  vmnUsername?: string;
  deviceType?: string;
  transport: 'bluetooth' | 'wifi-direct';
  transportMode?: 'ble' | 'classic' | 'desktop-bridge';
  connected: boolean;
  paired?: boolean;
  authenticated?: boolean;
  sasCode?: string;
  rssi?: number;
  lastSeenAt?: string;
}

export interface BluetoothPendingApproval {
  address: string;
  deviceName: string;
  claimedUsername: string;
  claimedVmnId: string;
  deviceType: string;
  sasCode: string;
  role: 'initiator' | 'responder';
  receivedAt: string;
}

export interface BluetoothConnectionHistoryItem {
  id: string;
  address: string;
  deviceName: string;
  vmnUsername?: string;
  vmnId?: string;
  event: 'connected' | 'disconnected' | 'paired' | 'rejected' | 'error';
  detail?: string;
  timestamp: string;
}

export interface InAppNotification {
  id: string;
  kind: 'call' | 'message' | 'system';
  title: string;
  body: string;
  createdAt: string;
  read: boolean;
  peerVmnId?: string;
}

