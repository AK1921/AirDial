import mongoose, { Document, Schema } from 'mongoose';

export type ContactStatus = 'pending' | 'accepted' | 'rejected' | 'blocked';
export type ContactSource = 'internet' | 'nearby' | 'qr';

export interface IContact extends Document {
  ownerVmnId: string;
  contactVmnId: string;
  requesterVmnId: string;
  status: ContactStatus;
  source?: ContactSource;
  peerPublicKey?: string;
  peerKeyFingerprint?: string;
  isTemporary?: boolean;
  lastSeenNearbyAt?: Date;
  nickname?: string;
  isFavourite: boolean;
  isMuted: boolean;
  groupName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const ContactSchema = new Schema<IContact>(
  {
    ownerVmnId: { type: String, required: true, index: true },
    contactVmnId: { type: String, required: true, index: true },
    requesterVmnId: { type: String, required: true },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'rejected', 'blocked'],
      default: 'pending',
    },
    source: {
      type: String,
      enum: ['internet', 'nearby', 'qr'],
      default: 'internet',
    },
    peerPublicKey: { type: String },
    peerKeyFingerprint: { type: String, index: true },
    isTemporary: { type: Boolean, default: false },
    lastSeenNearbyAt: { type: Date },
    nickname: { type: String, trim: true, maxlength: 64 },
    isFavourite: { type: Boolean, default: false },
    isMuted: { type: Boolean, default: false },
    groupName: { type: String, trim: true, maxlength: 40 },
  },
  { timestamps: true }
);

ContactSchema.index({ ownerVmnId: 1, contactVmnId: 1 }, { unique: true });

export const Contact = mongoose.model<IContact>('Contact', ContactSchema);

