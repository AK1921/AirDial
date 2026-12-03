import { AuditCategory, AuditLog } from '../models/AuditLog';

export interface LogAuditInput {
  category: AuditCategory;
  action: string;
  actorVmnId?: string;
  targetVmnId?: string;
  ipAddress?: string;
  deviceId?: string;
  severity?: 'info' | 'warn' | 'critical';
  details?: Record<string, unknown>;
}

export async function logAudit(input: LogAuditInput): Promise<void> {
  try {
    await AuditLog.create({
      category: input.category,
      action: input.action,
      actorVmnId: input.actorVmnId,
      targetVmnId: input.targetVmnId,
      ipAddress: input.ipAddress,
      deviceId: input.deviceId,
      severity: input.severity || 'info',
      details: input.details,
    });
  } catch (err) {
    // Never crash business logic on audit write failure, but log to stderr
    console.error('[AuditLog] Failed to write audit entry:', (err as Error).message);
  }
}

