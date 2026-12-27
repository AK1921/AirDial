import mongoose, { Document, Schema } from 'mongoose';

export interface IFeatureFlags {
  userSearch: boolean;
  qrInvite: boolean;
  nearbyDiscovery: boolean;
  nearbyChat: boolean;
  nearbyCalls: boolean;
  e2eeAll: boolean;
  cookieAuth: boolean;
  enableAiVoicemail: boolean;
}

export interface ISystemConfig extends Document {
  key: string;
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
  featureFlags: IFeatureFlags;
  maintenanceMode: boolean;
  updatedByVmnId?: string;
  updatedAt: Date;
}

const SystemConfigSchema = new Schema<ISystemConfig>(
  {
    key: { type: String, required: true, unique: true, default: 'global' },
    limits: {
      outgoingCallsDay: { type: Number, default: 10 },
      outgoingCallsMonth: { type: Number, default: 150 },
      connectedMinutesDay: { type: Number, default: 60 },
      connectedMinutesMonth: { type: Number, default: 600 },
      audioCallMaxMinutes: { type: Number, default: 30 },
      videoCallMaxMinutes: { type: Number, default: 15 },
      simultaneousCalls: { type: Number, default: 1 },
      groupCallsEnabled: { type: Boolean, default: false },
    },
    storageSafeguards: {
      maxPendingMessages: { type: Number, default: 1000 },
      pendingSizeMb: { type: Number, default: 25 },
      queueRetentionDays: { type: Number, default: 30 },
      localRecordingWarnMb: { type: Number, default: 500 },
    },
    featureFlags: {
      userSearch: { type: Boolean, default: true },
      qrInvite: { type: Boolean, default: true },
      nearbyDiscovery: { type: Boolean, default: true },
      nearbyChat: { type: Boolean, default: true },
      nearbyCalls: { type: Boolean, default: false },
      e2eeAll: { type: Boolean, default: false },
      cookieAuth: { type: Boolean, default: false },
      enableAiVoicemail: { type: Boolean, default: false },
    },
    maintenanceMode: { type: Boolean, default: false },
    updatedByVmnId: { type: String },
  },
  { timestamps: true }
);

export const SystemConfig = mongoose.model<ISystemConfig>('SystemConfig', SystemConfigSchema);

