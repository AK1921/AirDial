import React, { useEffect, useState } from 'react';
import { Activity, ShieldAlert, RefreshCw } from 'lucide-react';
import { apiRequest } from '../services/api';
import { BreakdownBar, RingProgress } from './Charts';

export const AdminPortal: React.FC = () => {
  const [overview, setOverview] = useState<any>(null);
  const [users, setUsers] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [error, setError] = useState('');

  const load = async () => {
    setError('');
    try {
      const [ov, us, logs] = await Promise.all([
        apiRequest('/api/admin/overview'),
        apiRequest('/api/admin/users'),
        apiRequest('/api/admin/audit-logs'),
      ]);
      setOverview(ov);
      setUsers(us.users || []);
      setAuditLogs(logs.logs || []);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const toggleSuspend = async (vmnId: string, isSuspended: boolean) => {
    await apiRequest(`/api/admin/users/${vmnId}/suspend`, {
      method: 'PATCH',
      body: JSON.stringify({ isSuspended: !isSuspended }),
    });
    load();
  };

  if (error) {
    return <div className="vmn-card">Admin error: {error}</div>;
  }
  if (!overview) {
    return <div className="vmn-card">Loading administration telemetry...</div>;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ margin: 0, fontSize: 18, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Activity size={18} /> Administration &amp; Zero-Cost Infrastructure Monitor
        </h2>
        <button type="button" className="vmn-btn" onClick={load}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      <div className="vmn-grid-3">
        <div className="vmn-card">
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Deployment &amp; Billing</div>
          <div style={{ fontSize: 18, fontWeight: 700, marginTop: 4 }}>
            Mode: {overview.deploymentMode}
          </div>
          <div style={{ fontSize: 12, color: 'var(--success)', marginTop: 4 }}>
            Paid Infrastructure: {overview.paidInfrastructureEnabled ? 'ENABLED' : 'DISABLED (₹0)'}
          </div>
        </div>

        <div className="vmn-card">
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Backend &amp; Database</div>
          <div style={{ fontSize: 18, fontWeight: 700, marginTop: 4 }}>
            {overview.backendStatus} / {overview.databaseStatus}
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
            Sockets: {overview.activeSocketConnections} · Online Users: {overview.onlineUsersCount}
          </div>
        </div>

        <div className="vmn-card">
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>WebRTC &amp; ICE Health</div>
          <div style={{ fontSize: 18, fontWeight: 700, marginTop: 4 }}>
            Active Calls: {overview.activeCalls}
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
            Direct: {overview.webrtc.directCalls} · TURN: {overview.webrtc.turnRelayedCalls} · STUN:{' '}
            {overview.stunConfigured ? 'Yes' : 'No'}
          </div>
        </div>

        <div className="vmn-card">
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Free Usage Control</div>
          <div style={{ fontSize: 15, fontWeight: 700, marginTop: 4 }}>
            Today: {overview.usage.dailyOutgoingStarts} starts /{' '}
            {Math.floor(overview.usage.dailyConnectedSeconds / 60)}m
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
            Month: {overview.usage.monthlyOutgoingStarts} starts /{' '}
            {Math.floor(overview.usage.monthlyConnectedSeconds / 60)}m
          </div>
        </div>

        <div className="vmn-card">
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Message Queue &amp; Push</div>
          <div style={{ fontSize: 16, fontWeight: 700, marginTop: 4 }}>
            Queued: {overview.messaging.pendingQueueCount} (
            {(overview.messaging.pendingQueueBytes / 1024).toFixed(1)} KB)
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
            VAPID: {overview.notifications.vapidConfigured ? 'Ready' : 'Off'} · FCM:{' '}
            {overview.notifications.fcmConfigured ? 'Ready' : 'Not configured'} · Failures:{' '}
            {overview.notifications.failuresLogged}
          </div>
        </div>

        <div className="vmn-card">
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Host CPU &amp; Memory</div>
          <div style={{ fontSize: 16, fontWeight: 700, marginTop: 4 }}>
            RSS: {(overview.system.rssBytes / (1024 * 1024)).toFixed(1)} MB
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
            CPUs: {overview.system.cpuCount} · Uptime: {overview.system.uptimeSeconds}s
          </div>
        </div>
      </div>

      <div className="vmn-grid-2">
        <div className="vmn-card">
          <h3 style={{ marginTop: 0, fontSize: 15 }}>WebRTC ICE Path Distribution</h3>
          <BreakdownBar
            segments={[
              { label: 'Direct P2P', value: overview.webrtc.directCalls, color: 'var(--success)' },
              { label: 'TURN Relayed', value: overview.webrtc.turnRelayedCalls, color: 'var(--warning)' },
              { label: 'Unclassified', value: overview.webrtc.unknownIceCalls, color: 'var(--primary)' },
            ]}
          />
        </div>
        <div className="vmn-card">
          <h3 style={{ marginTop: 0, fontSize: 15 }}>Host OS Memory Utilization</h3>
          <RingProgress
            value={Math.round((overview.system.osTotalMemBytes - overview.system.osFreeMemBytes) / (1024 * 1024))}
            max={Math.round(overview.system.osTotalMemBytes / (1024 * 1024))}
            label={`${Math.round((overview.system.osTotalMemBytes - overview.system.osFreeMemBytes) / (1024 * 1024 * 1024))} GB Used`}
            sublabel={`Total RAM: ${Math.round(overview.system.osTotalMemBytes / (1024 * 1024 * 1024))} GB · Node RSS: ${(overview.system.rssBytes / (1024 * 1024)).toFixed(1)} MB`}
          />
        </div>
      </div>

      <div className="vmn-grid-2">
        <div className="vmn-card">
          <h3 style={{ marginTop: 0, fontSize: 15 }}>User Management ({users.length})</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 280, overflowY: 'auto' }}>
            {users.map((u) => (
              <div
                key={u.vmnId}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: 8,
                  borderRadius: 8,
                  background: 'var(--surface-alt)',
                }}
              >
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>
                    {u.displayName} ({u.role})
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    @{u.username} · {u.vmnId}
                  </div>
                </div>
                <button
                  type="button"
                  className={`vmn-btn ${u.isSuspended ? 'vmn-btn-success' : 'vmn-btn-danger'}`}
                  onClick={() => toggleSuspend(u.vmnId, u.isSuspended)}
                >
                  {u.isSuspended ? 'Unsuspend' : 'Suspend'}
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="vmn-card">
          <h3 style={{ marginTop: 0, fontSize: 15, display: 'flex', alignItems: 'center', gap: 6 }}>
            <ShieldAlert size={15} /> Security &amp; Audit Events
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 280, overflowY: 'auto' }}>
            {auditLogs.map((log) => (
              <div
                key={log._id}
                style={{
                  padding: 8,
                  borderRadius: 8,
                  background: 'var(--surface-alt)',
                  fontSize: 12,
                }}
              >
                <strong>[{log.category}]</strong> {log.action} ·{' '}
                <span style={{ color: 'var(--text-muted)' }}>
                  {log.actorVmnId || 'system'} · {new Date(log.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

