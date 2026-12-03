import mongoose, { Document, Schema } from 'mongoose';

export type ContactStatus = 'pending' | 'accepted' | 'rejected' | 'blocked';

export interface IContact extends Document {
  ownerVmnId: string;
  contactVmnId: string;
  requesterVmnId: string;
  status: ContactStatus;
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
    nickname: { type: String, trim: true, maxlength: 64 },
    isFavourite: { type: Boolean, default: false },
    isMuted: { type: Boolean, default: false },
    groupName: { type: String, trim: true, maxlength: 40 },
  },
  { timestamps: true }
);

ContactSchema.index({ ownerVmnId: 1, contactVmnId: 1 }, { unique: true });

export const Contact = mongoose.model<IContact>('Contact', ContactSchema);

