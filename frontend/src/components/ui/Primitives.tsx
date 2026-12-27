import React from 'react';
import { Avatar } from '@astryxdesign/core/Avatar';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { StatusDot } from '@astryxdesign/core/StatusDot';

export const VmnAvatar: React.FC<{
  name: string;
  size?: 'sm' | 'md' | 'lg';
  online?: boolean;
}> = ({ name, size = 'md', online }) => {
  return (
    <div style={{ position: 'relative', display: 'inline-flex', flexShrink: 0 }}>
      <Avatar name={name} size={size} />
      {online !== undefined && (
        <span
          style={{
            position: 'absolute',
            right: -1,
            bottom: -1,
            padding: 2,
            borderRadius: '9999px',
            background: 'var(--surface)',
            display: 'inline-flex',
          }}
        >
          <StatusDot variant={online ? 'success' : 'neutral'} label={online ? 'Online' : 'Offline'} />
        </span>
      )}
    </div>
  );
};

export const VmnStatusPill: React.FC<{
  tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral';
  label: string;
  icon?: React.ReactNode;
}> = ({ tone, label, icon }) => {
  const dotVariant: 'success' | 'warning' | 'error' | 'accent' | 'neutral' =
    tone === 'success'
      ? 'success'
      : tone === 'warning'
        ? 'warning'
        : tone === 'danger'
          ? 'error'
          : tone === 'info'
            ? 'accent'
            : 'neutral';
  return (
    <span className={`vmn-status-pill vmn-status-${tone}`}>
      {icon ?? <StatusDot variant={dotVariant} label={label} />}
      <span>{label}</span>
    </span>
  );
};

export const VmnCountBadge: React.FC<{ count: number }> = ({ count }) => {
  if (!count || count <= 0) return null;
  return <Badge label={count > 99 ? '99+' : String(count)} variant="purple" />;
};

export const VmnEmptyState: React.FC<{
  title: string;
  description: string;
  icon?: React.ReactNode;
  actionLabel?: string;
  onAction?: () => void;
}> = ({ title, description, icon, actionLabel, onAction }) => {
  return (
    <EmptyState
      title={title}
      description={description}
      icon={icon}
      actions={
        actionLabel && onAction ? (
          <Button label={actionLabel} variant="primary" size="sm" onClick={onAction} />
        ) : undefined
      }
    />
  );
};

export const VmnSkeletonList: React.FC<{ rows?: number }> = ({ rows = 3 }) => (
  <div style={{ display: 'grid', gap: 10 }}>
    {Array.from({ length: rows }).map((_, i) => (
      <div
        key={i}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: '10px 12px',
          borderRadius: 12,
          background: 'var(--surface-alt)',
        }}
      >
        <Skeleton width={36} height={36} radius="rounded" index={i} />
        <div style={{ flex: 1, display: 'grid', gap: 6 }}>
          <Skeleton width="45%" height={13} index={i} />
          <Skeleton width="70%" height={10} index={i} />
        </div>
      </div>
    ))}
  </div>
);

export const AudioWaveform: React.FC<{ active?: boolean }> = ({ active = true }) => (
  <div className={`vmn-waveform ${active ? 'active' : ''}`} aria-hidden="true">
    <span />
    <span />
    <span />
    <span />
    <span />
  </div>
);
