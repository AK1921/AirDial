import mongoose, { Document, Schema } from 'mongoose';

export interface IUsageLedger extends Document {
  vmnId: string;
  periodType: 'daily' | 'monthly';
  periodKey: string; // YYYY-MM-DD or YYYY-MM
  outgoingStarts: number;
  connectedSeconds: number;
  updatedAt: Date;
}

const UsageLedgerSchema = new Schema<IUsageLedger>(
  {
    vmnId: { type: String, required: true, index: true },
    periodType: { type: String, enum: ['daily', 'monthly'], required: true },
    periodKey: { type: String, required: true },
    outgoingStarts: { type: Number, default: 0, min: 0 },
    connectedSeconds: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true }
);

UsageLedgerSchema.index({ vmnId: 1, periodType: 1, periodKey: 1 }, { unique: true });

export const UsageLedger = mongoose.model<IUsageLedger>('UsageLedger', UsageLedgerSchema);

