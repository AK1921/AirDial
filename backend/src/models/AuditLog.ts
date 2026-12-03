import mongoose, { Document, Schema } from 'mongoose';

export type AuditCategory =
  | 'auth'
  | 'session'
  | 'call'
  | 'security'
  | 'abuse'
  | 'recording'
  | 'admin'
  | 'notification';

export interface IAuditLog extends Document {
  category: AuditCategory;
  action: string;
  actorVmnId?: string;
  targetVmnId?: string;
  ipAddress?: string;
  deviceId?: string;
  severity: 'info' | 'warn' | 'critical';
  details?: Record<string, unknown>;
  createdAt: Date;
}

const AuditLogSchema = new Schema<IAuditLog>(
  {
    category: {
      type: String,
      enum: ['auth', 'session', 'call', 'security', 'abuse', 'recording', 'admin', 'notification'],
      required: true,
      index: true,
    },
    action: { type: String, required: true, index: true },
    actorVmnId: { type: String, index: true },
    targetVmnId: { type: String, index: true },
    ipAddress: { type: String },
    deviceId: { type: String },
    severity: { type: String, enum: ['info', 'warn', 'critical'], default: 'info' },
    details: { type: Schema.Types.Mixed },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

AuditLogSchema.index({ createdAt: -1 });

export const AuditLog = mongoose.model<IAuditLog>('AuditLog', AuditLogSchema);

