import { CallRecord, CallType } from '../models/CallRecord';
import { UsageLedger } from '../models/UsageLedger';
import { getSystemConfig } from './configService';

export function getPeriodKeys(now = new Date()): {
  dayKey: string;
  monthKey: string;
  nextDayReset: string;
  nextMonthReset: string;
} {
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');

  const nextDay = new Date(Date.UTC(yyyy, now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0));
  const nextMonth = new Date(Date.UTC(yyyy, now.getUTCMonth() + 1, 1, 0, 0, 0));

  return {
    dayKey: `${yyyy}-${mm}-${dd}`,
    monthKey: `${yyyy}-${mm}`,
    nextDayReset: nextDay.toISOString(),
    nextMonthReset: nextMonth.toISOString(),
  };
}

export interface UsageSummary {
  dayKey: string;
  monthKey: string;
  nextDayReset: string;
  nextMonthReset: string;
  daily: {
    outgoingStarts: number;
    outgoingStartsLimit: number;
    connectedSeconds: number;
    connectedMinutesLimit: number;
  };
  monthly: {
    outgoingStarts: number;
    outgoingStartsLimit: number;
    connectedSeconds: number;
    connectedMinutesLimit: number;
  };
  perCallMaxMinutes: {
    audio: number;
    video: number;
  };
  simultaneousCallsLimit: number;
  groupCallsEnabled: boolean;
}

export async function getUserUsageSummary(vmnId: string): Promise<UsageSummary> {
  const { dayKey, monthKey, nextDayReset, nextMonthReset } = getPeriodKeys();
  const [config, daily, monthly] = await Promise.all([
    getSystemConfig(),
    UsageLedger.findOne({ vmnId, periodType: 'daily', periodKey: dayKey }),
    UsageLedger.findOne({ vmnId, periodType: 'monthly', periodKey: monthKey }),
  ]);

  return {
    dayKey,
    monthKey,
    nextDayReset,
    nextMonthReset,
    daily: {
      outgoingStarts: daily?.outgoingStarts ?? 0,
      outgoingStartsLimit: config.limits.outgoingCallsDay,
      connectedSeconds: daily?.connectedSeconds ?? 0,
      connectedMinutesLimit: config.limits.connectedMinutesDay,
    },
    monthly: {
      outgoingStarts: monthly?.outgoingStarts ?? 0,
      outgoingStartsLimit: config.limits.outgoingCallsMonth,
      connectedSeconds: monthly?.connectedSeconds ?? 0,
      connectedMinutesLimit: config.limits.connectedMinutesMonth,
    },
    perCallMaxMinutes: {
      audio: config.limits.audioCallMaxMinutes,
      video: config.limits.videoCallMaxMinutes,
    },
    simultaneousCallsLimit: config.limits.simultaneousCalls,
    groupCallsEnabled: config.limits.groupCallsEnabled,
  };
}

export interface CallAllowanceCheck {
  allowed: boolean;
  reason?: string;
  maxCallDurationSeconds: number;
}

/**
 * Atomically checks and reserves an outgoing call start if within VMN free-tier limits.
 */
export async function checkAndReserveOutgoingCall(
  callerVmnId: string,
  calleeVmnId: string,
  callType: CallType
): Promise<CallAllowanceCheck> {
  const config = await getSystemConfig();
  const { dayKey, monthKey } = getPeriodKeys();

  // 1. Check simultaneous active calls for caller and callee
  const activeStates = ['initiating', 'ringing', 'connecting', 'connected', 'reconnecting'];
  const [callerActiveCount, calleeActiveCount] = await Promise.all([
    CallRecord.countDocuments({
      $or: [{ callerVmnId }, { calleeVmnId: callerVmnId }],
      state: { $in: activeStates },
    }),
    CallRecord.countDocuments({
      $or: [{ callerVmnId: calleeVmnId }, { calleeVmnId }],
      state: { $in: activeStates },
    }),
  ]);

  if (callerActiveCount >= config.limits.simultaneousCalls) {
    return {
      allowed: false,
      reason: 'Simultaneous call limit reached on your account.',
      maxCallDurationSeconds: 0,
    };
  }
  if (calleeActiveCount >= config.limits.simultaneousCalls) {
    return {
      allowed: false,
      reason: 'Recipient is currently on another call (busy).',
      maxCallDurationSeconds: 0,
    };
  }

  // 2. Ensure daily & monthly ledger docs exist
  await Promise.all([
    UsageLedger.updateOne(
      { vmnId: callerVmnId, periodType: 'daily', periodKey: dayKey },
      { $setOnInsert: { outgoingStarts: 0, connectedSeconds: 0 } },
      { upsert: true }
    ),
    UsageLedger.updateOne(
      { vmnId: callerVmnId, periodType: 'monthly', periodKey: monthKey },
      { $setOnInsert: { outgoingStarts: 0, connectedSeconds: 0 } },
      { upsert: true }
    ),
  ]);

  // 3. Check connected minutes allowance for caller
  const [dailyLedger, monthlyLedger] = await Promise.all([
    UsageLedger.findOne({ vmnId: callerVmnId, periodType: 'daily', periodKey: dayKey }),
    UsageLedger.findOne({ vmnId: callerVmnId, periodType: 'monthly', periodKey: monthKey }),
  ]);

  const dailyConnectedMaxSec = config.limits.connectedMinutesDay * 60;
  const monthlyConnectedMaxSec = config.limits.connectedMinutesMonth * 60;

  if ((dailyLedger?.connectedSeconds ?? 0) >= dailyConnectedMaxSec) {
    return {
      allowed: false,
      reason: 'Daily connected minutes allowance reached.',
      maxCallDurationSeconds: 0,
    };
  }
  if ((monthlyLedger?.connectedSeconds ?? 0) >= monthlyConnectedMaxSec) {
    return {
      allowed: false,
      reason: 'Monthly connected minutes allowance reached.',
      maxCallDurationSeconds: 0,
    };
  }

  // 4. Atomically increment daily outgoingStarts only if below limit
  const updatedDaily = await UsageLedger.findOneAndUpdate(
    {
      vmnId: callerVmnId,
      periodType: 'daily',
      periodKey: dayKey,
      outgoingStarts: { $lt: config.limits.outgoingCallsDay },
    },
    { $inc: { outgoingStarts: 1 } },
    { new: true }
  );

  if (!updatedDaily) {
    return {
      allowed: false,
      reason: `Daily outgoing call limit (${config.limits.outgoingCallsDay}) reached.`,
      maxCallDurationSeconds: 0,
    };
  }

  // 5. Atomically increment monthly outgoingStarts; rollback daily if monthly fails
  const updatedMonthly = await UsageLedger.findOneAndUpdate(
    {
      vmnId: callerVmnId,
      periodType: 'monthly',
      periodKey: monthKey,
      outgoingStarts: { $lt: config.limits.outgoingCallsMonth },
    },
    { $inc: { outgoingStarts: 1 } },
    { new: true }
  );

  if (!updatedMonthly) {
    await UsageLedger.updateOne(
      { vmnId: callerVmnId, periodType: 'daily', periodKey: dayKey },
      { $inc: { outgoingStarts: -1 } }
    );
    return {
      allowed: false,
      reason: `Monthly outgoing call limit (${config.limits.outgoingCallsMonth}) reached.`,
      maxCallDurationSeconds: 0,
    };
  }

  const perCallLimitSeconds =
    (callType === 'video' ? config.limits.videoCallMaxMinutes : config.limits.audioCallMaxMinutes) *
    60;

  const remainingDailySec = Math.max(0, dailyConnectedMaxSec - (dailyLedger?.connectedSeconds ?? 0));
  const remainingMonthlySec = Math.max(
    0,
    monthlyConnectedMaxSec - (monthlyLedger?.connectedSeconds ?? 0)
  );

  return {
    allowed: true,
    maxCallDurationSeconds: Math.min(perCallLimitSeconds, remainingDailySec, remainingMonthlySec),
  };
}

/**
 * Records connected call seconds for both participants ONLY if connected duration >= 10 seconds
 * and media was verified.
 */
export async function recordConnectedCallUsage(
  callerVmnId: string,
  calleeVmnId: string,
  connectedSeconds: number,
  mediaVerified: boolean
): Promise<number> {
  if (!mediaVerified || connectedSeconds < 10) {
    return 0;
  }

  const billed = Math.floor(connectedSeconds);
  const { dayKey, monthKey } = getPeriodKeys();

  const ops = [callerVmnId, calleeVmnId].flatMap((vmnId) => [
    UsageLedger.updateOne(
      { vmnId, periodType: 'daily', periodKey: dayKey },
      { $inc: { connectedSeconds: billed }, $setOnInsert: { outgoingStarts: 0 } },
      { upsert: true }
    ),
    UsageLedger.updateOne(
      { vmnId, periodType: 'monthly', periodKey: monthKey },
      { $inc: { connectedSeconds: billed }, $setOnInsert: { outgoingStarts: 0 } },
      { upsert: true }
    ),
  ]);

  await Promise.all(ops);
  return billed;
}

