import mongoose, { Document, Schema } from 'mongoose';

export type CallType = 'audio' | 'video';
export type CallState =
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
export type CallTransport = 'internet-webrtc' | 'wifi-direct' | 'bluetooth';

export interface ICallRecord extends Document {
  callId: string;
  callerVmnId: string;
  calleeVmnId: string;
  type: CallType;
  state: CallState;
  transport: CallTransport;
  initiatedAt: Date;
  mediaVerifiedAt?: Date;
  connectedAt?: Date;
  endedAt?: Date;
  durationSeconds: number;
  billedSeconds: number;
  iceType: 'direct' | 'turn' | 'unknown';
  failureReason?: string;
  endedByVmnId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const CallRecordSchema = new Schema<ICallRecord>(
  {
    callId: { type: String, required: true, unique: true, index: true },
    callerVmnId: { type: String, required: true, index: true },
    calleeVmnId: { type: String, required: true, index: true },
    type: { type: String, enum: ['audio', 'video'], required: true },
    state: {
      type: String,
      enum: [
        'initiating',
        'ringing',
        'connecting',
        'connected',
        'reconnecting',
        'rejected',
        'busy',
        'missed',
        'failed',
        'ended',
      ],
      default: 'initiating',
    },
    transport: {
      type: String,
      enum: ['internet-webrtc', 'wifi-direct', 'bluetooth'],
      default: 'internet-webrtc',
    },
    initiatedAt: { type: Date, default: Date.now },
    mediaVerifiedAt: { type: Date },
    connectedAt: { type: Date },
    endedAt: { type: Date },
    durationSeconds: { type: Number, default: 0 },
    billedSeconds: { type: Number, default: 0 },
    iceType: { type: String, enum: ['direct', 'turn', 'unknown'], default: 'unknown' },
    failureReason: { type: String },
    endedByVmnId: { type: String },
  },
  { timestamps: true }
);

CallRecordSchema.index({ callerVmnId: 1, initiatedAt: -1 });
CallRecordSchema.index({ calleeVmnId: 1, initiatedAt: -1 });

export const CallRecord = mongoose.model<ICallRecord>('CallRecord', CallRecordSchema);

