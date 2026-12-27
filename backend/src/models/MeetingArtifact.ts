import mongoose, { Document, Schema } from 'mongoose';

export interface ITranscriptSegment {
  id: string;
  speakerLabel: string;
  text: string;
  timestampMs: number;
  createdAt: string;
}

export interface IMeetingArtifact extends Document {
  callId: string;
  participants: string[];
  notes: string;
  summary?: string;
  transcriptSegments: ITranscriptSegment[];
  updatedByVmnId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const TranscriptSegmentSchema = new Schema<ITranscriptSegment>(
  {
    id: { type: String, required: true },
    speakerLabel: { type: String, required: true, maxlength: 80 },
    text: { type: String, required: true, maxlength: 4000 },
    timestampMs: { type: Number, required: true, default: 0 },
    createdAt: { type: String, required: true },
  },
  { _id: false }
);

const MeetingArtifactSchema = new Schema<IMeetingArtifact>(
  {
    callId: { type: String, required: true, unique: true, index: true },
    participants: [{ type: String, required: true, index: true }],
    notes: { type: String, default: '', maxlength: 50000 },
    summary: { type: String, maxlength: 20000 },
    transcriptSegments: { type: [TranscriptSegmentSchema], default: [] },
    updatedByVmnId: { type: String },
  },
  { timestamps: true }
);

export const MeetingArtifact = mongoose.model<IMeetingArtifact>(
  'MeetingArtifact',
  MeetingArtifactSchema
);

