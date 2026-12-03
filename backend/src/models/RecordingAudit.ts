import mongoose, { Document, Schema } from 'mongoose';

export interface IRecordingAudit extends Document {
  recordingId: string;
  callId: string;
  ownerVmnId: string;
  peerVmnId: string;
  mediaType: 'audio' | 'video';
  consentGivenBy: string[];
  durationSeconds: number;
  fileSizeBytes: number;
  platform: 'web' | 'android';
  status: 'active' | 'stopped' | 'deleted';
  startedAt: Date;
  stoppedAt?: Date;
  deletedAt?: Date;
}

const RecordingAuditSchema = new Schema<IRecordingAudit>(
  {
    recordingId: { type: String, required: true, unique: true, index: true },
    callId: { type: String, required: true, index: true },
    ownerVmnId: { type: String, required: true, index: true },
    peerVmnId: { type: String, required: true },
    mediaType: { type: String, enum: ['audio', 'video'], required: true },
    consentGivenBy: [{ type: String }],
    durationSeconds: { type: Number, default: 0 },
    fileSizeBytes: { type: Number, default: 0 },
    platform: { type: String, enum: ['web', 'android'], required: true },
    status: { type: String, enum: ['active', 'stopped', 'deleted'], default: 'active' },
    startedAt: { type: Date, default: Date.now },
    stoppedAt: { type: Date },
    deletedAt: { type: Date },
  },
  { timestamps: true }
);

export const RecordingAudit = mongoose.model<IRecordingAudit>(
  'RecordingAudit',
  RecordingAuditSchema
);

