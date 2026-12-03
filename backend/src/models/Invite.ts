import mongoose, { Document, Schema } from 'mongoose';

export interface IInvite extends Document {
  tokenHash: string;
  creatorVmnId: string;
  singleUse: boolean;
  usedCount: number;
  revokedAt?: Date | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const InviteSchema = new Schema<IInvite>(
  {
    tokenHash: { type: String, required: true, unique: true, index: true },
    creatorVmnId: { type: String, required: true, index: true },
    singleUse: { type: Boolean, default: false },
    usedCount: { type: Number, default: 0 },
    revokedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true, index: true },
  },
  { timestamps: true }
);

export const Invite = mongoose.model<IInvite>('Invite', InviteSchema);

