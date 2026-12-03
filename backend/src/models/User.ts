import mongoose, { Document, Schema } from 'mongoose';

export type AvailabilityStatus = 'online' | 'away' | 'busy' | 'offline';
export type UserRole = 'user' | 'admin';

export interface IPrivacyPreferences {
  showOnlineStatus: boolean;
  showReadReceipts: boolean;
  allowCallsFrom: 'everyone' | 'contacts';
  allowMessagesFrom: 'everyone' | 'contacts';
  showMessagePreviewInNotifications: boolean;
}

export interface INotificationPreferences {
  callsEnabled: boolean;
  messagesEnabled: boolean;
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  ringtone: string;
  messageSound: string;
  quietHoursEnabled: boolean;
  quietHoursStart: string; // HH:mm
  quietHoursEnd: string;   // HH:mm
  doNotDisturb: boolean;
}

export interface IUser extends Document {
  vmnId: string;
  username: string;
  displayName: string;
  profileImage: string;
  bio: string;
  availabilityStatus: AvailabilityStatus;
  email?: string;
  phoneNumber?: string;
  passwordHash: string;
  recoveryCodeHash?: string;
  role: UserRole;
  isSuspended: boolean;
  e2eePublicKey?: string;
  privacyPreferences: IPrivacyPreferences;
  notificationPreferences: INotificationPreferences;
  blockedVmnIds: string[];
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    vmnId: { type: String, required: true, unique: true, index: true },
    username: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      minlength: 3,
      maxlength: 32,
      index: true,
    },
    displayName: { type: String, required: true, trim: true, maxlength: 64 },
    profileImage: { type: String, default: '' },
    bio: { type: String, default: '', maxlength: 240 },
    availabilityStatus: {
      type: String,
      enum: ['online', 'away', 'busy', 'offline'],
      default: 'online',
    },
    email: { type: String, trim: true, lowercase: true, sparse: true, unique: true },
    phoneNumber: { type: String, trim: true, sparse: true },
    passwordHash: { type: String, required: true, select: false },
    recoveryCodeHash: { type: String, select: false },
    role: { type: String, enum: ['user', 'admin'], default: 'user' },
    isSuspended: { type: Boolean, default: false },
    e2eePublicKey: { type: String, default: '' },
    privacyPreferences: {
      showOnlineStatus: { type: Boolean, default: true },
      showReadReceipts: { type: Boolean, default: true },
      allowCallsFrom: { type: String, enum: ['everyone', 'contacts'], default: 'everyone' },
      allowMessagesFrom: { type: String, enum: ['everyone', 'contacts'], default: 'everyone' },
      showMessagePreviewInNotifications: { type: Boolean, default: true },
    },
    notificationPreferences: {
      callsEnabled: { type: Boolean, default: true },
      messagesEnabled: { type: Boolean, default: true },
      soundEnabled: { type: Boolean, default: true },
      vibrationEnabled: { type: Boolean, default: true },
      ringtone: { type: String, default: 'vmn-classic' },
      messageSound: { type: String, default: 'vmn-chime' },
      quietHoursEnabled: { type: Boolean, default: false },
      quietHoursStart: { type: String, default: '22:00' },
      quietHoursEnd: { type: String, default: '07:00' },
      doNotDisturb: { type: Boolean, default: false },
    },
    blockedVmnIds: [{ type: String }],
  },
  { timestamps: true }
);

UserSchema.index({ displayName: 'text', username: 'text', vmnId: 'text' });

export const User = mongoose.model<IUser>('User', UserSchema);

