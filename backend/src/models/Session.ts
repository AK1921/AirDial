import mongoose, { Document, Schema } from 'mongoose';

export type DevicePlatform = 'web' | 'android';

export interface IWebPushSubscription {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface ISession extends Document {
  userId: mongoose.Types.ObjectId;
  vmnId: string;
  deviceId: string;
  deviceName: string;
  platform: DevicePlatform;
  refreshTokenHash: string;
  fcmToken?: string;
  webPushSubscription?: IWebPushSubscription;
  ipAddress?: string;
  userAgent?: string;
  lastActiveAt: Date;
  expiresAt: Date;
  revokedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const SessionSchema = new Schema<ISession>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    vmnId: { type: String, required: true, index: true },
    deviceId: { type: String, required: true },
    deviceName: { type: String, required: true, maxlength: 80 },
    platform: { type: String, enum: ['web', 'android'], required: true },
    refreshTokenHash: { type: String, required: true, select: false },
    fcmToken: { type: String, default: '' },
    webPushSubscription: {
      endpoint: { type: String },
      keys: {
        p256dh: { type: String },
        auth: { type: String },
      },
    },
    ipAddress: { type: String },
    userAgent: { type: String },
    lastActiveAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true, index: true },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

SessionSchema.index({ userId: 1, deviceId: 1 }, { unique: true });

export const Session = mongoose.model<ISession>('Session', SessionSchema);

