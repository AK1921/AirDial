import React from 'react';
import { CallRecordItem } from '../types/vmn';

interface RingProgressProps {
  value: number;
  max: number;
  label: string;
  sublabel: string;
  color?: string;
}

export const RingProgress: React.FC<RingProgressProps> = ({
  value,
  max,
  label,
  sublabel,
  color = 'var(--primary)',
}) => {
  const safeMax = Math.max(1, max);
  const pct = Math.min(100, Math.round((value / safeMax) * 100));
  const r = 34;
  const circ = 2 * Math.PI * r;
  const offset = circ - (pct / 100) * circ;

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
      <svg width="84" height="84" viewBox="0 0 84 84" style={{ flexShrink: 0 }}>
        <circle
          cx="42"
          cy="42"
          r={r}
          fill="none"
          stroke="var(--surface-alt)"
          strokeWidth="8"
        />
        <circle
          cx="42"
          cy="42"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
          transform="rotate(-90 42 42)"
          style={{ transition: 'stroke-dashoffset 0.4s ease' }}
        />
        <text
          x="42"
          y="46"
          textAnchor="middle"
          fontSize="14"
          fontWeight="700"
          fill="var(--text)"
        >
          {pct}%
        </text>
      </svg>
      <div>
        <div style={{ fontSize: 13, fontWeight: 700 }}>{label}</div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{sublabel}</div>
      </div>
    </div>
  );
};

interface CallActivityBarChartProps {
  calls: CallRecordItem[];
}

export const CallActivityBarChart: React.FC<CallActivityBarChartProps> = ({ calls }) => {
  const days: Array<{ key: string; label: string; audio: number; video: number; missed: number }> = [];
  const now = new Date();
  const dayKey = (date: Date) => [date.getFullYear(), date.getMonth(), date.getDate()].join('-');

  for (let i = 6; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const key = dayKey(d);
    const label = d.toLocaleDateString(undefined, { weekday: 'short' });
    days.push({ key, label, audio: 0, video: 0, missed: 0 });
  }

  const dayMap = new Map(days.map((d) => [d.key, d]));
  for (const c of calls) {
    const key = dayKey(new Date(c.initiatedAt));
    const bucket = dayMap.get(key);
    if (!bucket) continue;
    if (c.state === 'missed' || c.state === 'rejected' || c.state === 'failed') {
      bucket.missed += 1;
    } else if (c.type === 'video') {
      bucket.video += 1;
    } else {
      bucket.audio += 1;
    }
  }

  if (days.every(day => !day.audio && !day.video && !day.missed)) {
    return <p className="vmn-chart-empty">No calls in the last seven days.</p>;
  }

  const maxTotal = Math.max(
    1,
    ...days.map((d) => d.audio + d.video + d.missed)
  );

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
          height: 140,
          gap: 10,
          padding: '12px 4px 6px',
          borderBottom: '1px solid var(--border)',
        }}
      >
        {days.map((d) => {
          const total = d.audio + d.video + d.missed;
          const heightPct = total === 0 ? 4 : Math.max(12, Math.round((total / maxTotal) * 100));
          const audioPct = total ? (d.audio / total) * 100 : 0;
          const videoPct = total ? (d.video / total) * 100 : 0;
          const missedPct = total ? (d.missed / total) * 100 : 0;

          return (
            <div
              key={d.key}
              style={{
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                height: '100%',
                justifyContent: 'flex-end',
                gap: 6,
              }}
              title={`${d.label}: ${d.audio} audio, ${d.video} video, ${d.missed} missed`}
            >
              <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                {total > 0 ? total : ''}
              </span>
              <div
                style={{
                  width: '100%',
                  maxWidth: 32,
                  height: `${heightPct}%`,
                  borderRadius: 8,
                  overflow: 'hidden',
                  display: 'flex',
                  flexDirection: 'column',
                  background: total === 0 ? 'var(--surface-alt)' : 'transparent',
                }}
              >
                {missedPct > 0 && (
                  <div style={{ height: `${missedPct}%`, background: 'var(--danger)' }} />
                )}
                {videoPct > 0 && (
                  <div style={{ height: `${videoPct}%`, background: 'var(--primary)' }} />
                )}
                {audioPct > 0 && (
                  <div style={{ height: `${audioPct}%`, background: 'var(--success)' }} />
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 6, gap: 10 }}>
        {days.map((d) => (
          <div
            key={d.key}
            style={{ flex: 1, textAlign: 'center', fontSize: 11, color: 'var(--text-muted)' }}
          >
            {d.label}
          </div>
        ))}
      </div>
      <div
        style={{
          display: 'flex',
          gap: 14,
          marginTop: 10,
          fontSize: 11,
          color: 'var(--text-muted)',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span className="vmn-dot online" /> Audio
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span className="vmn-dot" style={{ background: 'var(--primary)' }} /> Video
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span className="vmn-dot" style={{ background: 'var(--danger)' }} /> Missed/Rejected
        </span>
      </div>
    </div>
  );
};

interface BreakdownSegment {
  label: string;
  value: number;
  color: string;
}

export const BreakdownBar: React.FC<{ segments: BreakdownSegment[] }> = ({ segments }) => {
  const total = segments.reduce((s, x) => s + x.value, 0);

  return (
    <div>
      <div
        style={{
          height: 14,
          borderRadius: 999,
          overflow: 'hidden',
          background: 'var(--surface-alt)',
          display: 'flex',
        }}
      >
        {total === 0 ? (
          <div style={{ width: '100%', background: 'var(--surface-alt)' }} />
        ) : (
          segments.map((seg) =>
            seg.value > 0 ? (
              <div
                key={seg.label}
                style={{
                  width: `${(seg.value / total) * 100}%`,
                  background: seg.color,
                }}
                title={`${seg.label}: ${seg.value}`}
              />
            ) : null
          )
        )}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 8, fontSize: 12 }}>
        {segments.map((seg) => (
          <span key={seg.label} style={{ color: 'var(--text-muted)' }}>
            <strong style={{ color: seg.color }}>●</strong> {seg.label}: {seg.value}
          </span>
        ))}
      </div>
    </div>
  );
};

