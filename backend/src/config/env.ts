import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

export type DeploymentMode = 'local' | 'free-online';

export interface EnvConfig {
  nodeEnv: string;
  port: number;
  deploymentMode: DeploymentMode;
  corsOrigins: string[];
  mongodbUri: string;
  jwtAccessSecret: string;
  jwtRefreshSecret: string;
  jwtAccessExpiresIn: string;
  jwtRefreshExpiresIn: string;
  stunUrls: string[];
  turnUrls: string[];
  turnUsername: string;
  turnCredential: string;
  turnStaticSecret: string;
  vapidPublicKey: string;
  vapidPrivateKey: string;
  vapidSubject: string;
  fcmServiceAccountPath: string;
  openRingUrl: string;
  enableAiVoicemail: boolean;
  aiVoicemailTimeoutSec: number;
  limits: {
    outgoingCallsDay: number;
    outgoingCallsMonth: number;
    connectedMinutesDay: number;
    connectedMinutesMonth: number;
    audioCallMaxMinutes: number;
    videoCallMaxMinutes: number;
    simultaneousCalls: number;
    groupCallsEnabled: boolean;
  };
  storageSafeguards: {
    maxPendingMessages: number;
    pendingSizeMb: number;
    queueRetentionDays: number;
    localRecordingWarnMb: number;
  };
  enablePaidInfrastructure: boolean;
}

function parseList(val: string | undefined, fallback: string[] = []): string[] {
  if (!val) return fallback;
  return val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export const env: EnvConfig = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 4000),
  deploymentMode: process.env.DEPLOYMENT_MODE === 'free-online' ? 'free-online' : 'local',
  corsOrigins: parseList(process.env.CORS_ORIGIN, [
    'http://localhost:5173',
    'http://localhost:3000',
    'capacitor://localhost',
    'http://localhost',
  ]),
  mongodbUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/vmn',
  jwtAccessSecret:
    process.env.JWT_ACCESS_SECRET || 'vmn-dev-access-secret-change-in-production-32chars',
  jwtRefreshSecret:
    process.env.JWT_REFRESH_SECRET || 'vmn-dev-refresh-secret-change-in-production-32chars',
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  stunUrls: parseList(process.env.STUN_URLS, [
    'stun:stun.l.google.com:19302',
    'stun:stun1.l.google.com:19302',
  ]),
  turnUrls: parseList(process.env.TURN_URLS, []),
  turnUsername: process.env.TURN_USERNAME || '',
  turnCredential: process.env.TURN_CREDENTIAL || '',
  turnStaticSecret: process.env.TURN_STATIC_SECRET || '',
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY || '',
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY || '',
  vapidSubject: process.env.VAPID_SUBJECT || 'mailto:admin@vmn.local',
  fcmServiceAccountPath: process.env.FCM_SERVICE_ACCOUNT_PATH || '',
  openRingUrl: (process.env.OPENRING_URL || 'http://127.0.0.1:8000').replace(/\/+$/, ''),
  enableAiVoicemail: process.env.ENABLE_AI_VOICEMAIL === 'true',
  aiVoicemailTimeoutSec: Number(process.env.AI_VOICEMAIL_TIMEOUT_SEC || 15),
  limits: {
    outgoingCallsDay: Number(process.env.LIMIT_OUTGOING_CALLS_DAY || 10),
    outgoingCallsMonth: Number(process.env.LIMIT_OUTGOING_CALLS_MONTH || 150),
    connectedMinutesDay: Number(process.env.LIMIT_CONNECTED_MINUTES_DAY || 60),
    connectedMinutesMonth: Number(process.env.LIMIT_CONNECTED_MINUTES_MONTH || 600),
    audioCallMaxMinutes: Number(process.env.LIMIT_AUDIO_CALL_MAX_MINUTES || 30),
    videoCallMaxMinutes: Number(process.env.LIMIT_VIDEO_CALL_MAX_MINUTES || 15),
    simultaneousCalls: Number(process.env.LIMIT_SIMULTANEOUS_CALLS || 1),
    groupCallsEnabled: process.env.LIMIT_GROUP_CALLS_ENABLED === 'true',
  },
  storageSafeguards: {
    maxPendingMessages: Number(process.env.STORAGE_MAX_PENDING_MESSAGES || 1000),
    pendingSizeMb: Number(process.env.STORAGE_PENDING_SIZE_MB || 25),
    queueRetentionDays: Number(process.env.STORAGE_QUEUE_RETENTION_DAYS || 30),
    localRecordingWarnMb: Number(process.env.STORAGE_LOCAL_RECORDING_WARN_MB || 500),
  },
  // Mode C: Paid infrastructure strictly disabled by default
  enablePaidInfrastructure: false,
};

/**
 * Checks whether an HTTP/WebSocket Origin is allowed by CORS_ORIGIN.
 * Supports exact origins and wildcard subdomains like "https://*.vercel.app".
 */
export function isCorsOriginAllowed(origin: string | undefined): boolean {
  if (!origin) return true; // Same-origin, curl, or mobile native requests
  for (const allowed of env.corsOrigins) {
    if (allowed === '*') return true;
    if (allowed === origin) return true;
    if (allowed.includes('*')) {
      const escaped: string = allowed
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\\\*/g, '[^.]+');
      if (new RegExp(`^${escaped}$`).test(origin)) {
        return true;
      }
    }
  }
  return false;
}

