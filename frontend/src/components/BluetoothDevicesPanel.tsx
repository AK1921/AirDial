import React, { useEffect, useState } from 'react';
import {
  Bluetooth,
  BluetoothConnected,
  BluetoothSearching,
  CheckCircle2,
  History,
  Laptop,
  Link2,
  MessageSquare,
  Radio,
  ShieldAlert,
  ShieldCheck,
  Signal,
  Smartphone,
  Unlink,
  Wifi,
  XCircle,
} from 'lucide-react';
import {
  BluetoothCapabilities,
  bluetoothService,
} from '../services/bluetoothService';
import {
  BluetoothConnectionHistoryItem,
  BluetoothPendingApproval,
  NearbyPeer,
} from '../types/vmn';

interface BluetoothDevicesPanelProps {
  currentUser: { vmnId: string; username: string; displayName: string } | null;
  wifiStatus: { supported: boolean; enabled: boolean; reason?: string };
  wifiPeers: NearbyPeer[];
  onDiscoverWifiPeers: () => Promise<void>;
  onOpenBluetoothChat: (peerVmnId: string) => void;
  onToast: (message: string) => void;
}

function renderRssiLabel(rssi?: number): { label: string; bars: number } {
  if (typeof rssi !== 'number') return { label: 'N/A', bars: 0 };
  if (rssi >= -60) return { label: `${rssi} dBm (Strong)`, bars: 3 };
  if (rssi >= -78) return { label: `${rssi} dBm (Good)`, bars: 2 };
  return { label: `${rssi} dBm (Weak)`, bars: 1 };
}

function DeviceTypeIcon({ deviceType }: { deviceType?: string }) {
  const lower = (deviceType || '').toLowerCase();
  if (lower.includes('laptop') || lower.includes('desktop') || lower.includes('computer')) {
    return <Laptop size={15} />;
  }
  if (lower.includes('android') || lower.includes('phone')) {
    return <Smartphone size={15} />;
  }
  return <Bluetooth size={15} />;
}

export const BluetoothDevicesPanel: React.FC<BluetoothDevicesPanelProps> = ({
  currentUser,
  wifiStatus,
  wifiPeers,
  onDiscoverWifiPeers,
  onOpenBluetoothChat,
  onToast,
}) => {
  const [caps, setCaps] = useState<BluetoothCapabilities | null>(null);
  const [peers, setPeers] = useState<NearbyPeer[]>(bluetoothService.getPeers());
  const [approvals, setApprovals] = useState<BluetoothPendingApproval[]>(
    bluetoothService.getPendingApprovals()
  );
  const [history, setHistory] = useState<BluetoothConnectionHistoryItem[]>(
    bluetoothService.getHistory()
  );
  const [advertising, setAdvertising] = useState(bluetoothService.isAdvertising());
  const [scanning, setScanning] = useState(bluetoothService.isScanning());
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [pairingId, setPairingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [airDialOnlyFilter, setAirDialOnlyFilter] = useState(true);
  const [showNameToNearby, setShowNameToNearby] = useState(true);
  const [customBtName, setCustomBtName] = useState(
    () => localStorage.getItem('vmn_bt_display_name') || currentUser?.username || ''
  );

  const refreshCaps = async () => {
    try {
      const c = await bluetoothService.getCapabilities();
      setCaps(c);
      setAdvertising(c.advertising);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to inspect Bluetooth hardware');
    }
  };

  useEffect(() => {
    if (currentUser) {
      bluetoothService.setLocalIdentity(currentUser);
    }
    void refreshCaps();
    const unsub = bluetoothService.subscribe(() => {
      setPeers(bluetoothService.getPeers());
      setApprovals(bluetoothService.getPendingApprovals());
      setHistory(bluetoothService.getHistory());
      setAdvertising(bluetoothService.isAdvertising());
      setScanning(bluetoothService.isScanning());
    });
    return () => {
      unsub();
    };
  }, [currentUser]);

  const handleRequestPermissions = async () => {
    setErrorMsg(null);
    const res = await bluetoothService.requestPermissions();
    if (!res.granted) {
      setErrorMsg(res.reason || 'Bluetooth permission denied');
      onToast(res.reason || 'Bluetooth permission denied');
    } else {
      onToast('Bluetooth permissions granted');
    }
    await refreshCaps();
  };

  const handleDiscover = async () => {
    setErrorMsg(null);
    try {
      const found = await bluetoothService.discoverNearbyDevices(airDialOnlyFilter);
      onToast(`Bluetooth scan complete: ${found.length} device(s) listed`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bluetooth discovery failed';
      setErrorMsg(msg);
      onToast(msg);
    }
  };

  const handleToggleAdvertising = async () => {
    setErrorMsg(null);
    try {
      if (advertising) {
        await bluetoothService.stopAdvertising();
        onToast('Stopped Bluetooth advertising');
      } else {
        const label = showNameToNearby ? customBtName.trim() || currentUser?.username : undefined;
        if (label) localStorage.setItem('vmn_bt_display_name', label);
        await bluetoothService.startAdvertising(label);
        onToast(`Advertising AirDial${label ? ` as "${label}"` : ' (private ephemeral ID)'}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to toggle Bluetooth advertising';
      setErrorMsg(msg);
      onToast(msg);
    }
  };

  const handlePair = async (address: string) => {
    setErrorMsg(null);
    setPairingId(address);
    try {
      const ok = await bluetoothService.pairDevice(address);
      onToast(ok ? 'Device paired via OS Bluetooth' : 'Pairing was not completed');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Pairing failed';
      setErrorMsg(msg);
      onToast(msg);
    } finally {
      setPairingId(null);
    }
  };

  const handleConnect = async (peer: NearbyPeer) => {
    setErrorMsg(null);
    setConnectingId(peer.id);
    try {
      await bluetoothService.connectToPeer(
        peer.id,
        peer.transportMode === 'classic' ? 'classic' : 'ble'
      );
      onToast(`Connected to ${peer.name}. Verify SAS code to start messaging.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Connection failed';
      setErrorMsg(msg);
      onToast(msg);
    } finally {
      setConnectingId(null);
    }
  };

  const handleDisconnect = async (address: string) => {
    setErrorMsg(null);
    try {
      await bluetoothService.disconnectPeer(address);
      onToast('Bluetooth device disconnected');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Disconnect failed');
    }
  };

  const connectedPeers = peers.filter((p) => p.connected);
  const availablePeers = peers.filter((p) => !p.connected);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Status & Controls */}
      <div className="vmn-grid-2">
        <div className="vmn-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              {scanning ? <BluetoothSearching size={18} /> : <Bluetooth size={18} />}
              Bluetooth Devices
            </h3>
            <span
              className="vmn-badge"
              style={{
                background: caps?.enabled ? 'rgba(16,185,129,0.16)' : 'rgba(239,68,68,0.16)',
                color: caps?.enabled ? '#10b981' : '#ef4444',
              }}
            >
              {caps?.supported ? (caps.enabled ? 'Enabled' : 'Disabled') : 'Unavailable'}
            </span>
          </div>

          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 8 }}>
            {caps?.reason || 'Checking Bluetooth adapter capabilities...'}
          </p>

          {caps?.adapterName && (
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 10 }}>
              Adapter: <strong>{caps.adapterName}</strong> · VMN Identity:{' '}
              <strong>@{currentUser?.username || 'guest'}</strong>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 10 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                type="text"
                className="vmn-input"
                style={{ maxWidth: 220, padding: '6px 10px', fontSize: 12 }}
                placeholder="Your Bluetooth display name (e.g. user1)"
                value={customBtName}
                onChange={(e) => setCustomBtName(e.target.value)}
              />
              <label style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={showNameToNearby}
                  onChange={(e) => setShowNameToNearby(e.target.checked)}
                />
                Show my name to nearby devices
              </label>
            </div>
            {caps?.platform === 'web-bluetooth' && (
              <label style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer', color: 'var(--text-muted)' }}>
                <input
                  type="checkbox"
                  checked={airDialOnlyFilter}
                  onChange={(e) => setAirDialOnlyFilter(e.target.checked)}
                />
                Filter: Show only AirDial devices (hides Unknown BLE devices)
              </label>
            )}
          </div>

          {errorMsg && (
            <div
              style={{
                padding: '8px 10px',
                borderRadius: 8,
                background: 'rgba(239,68,68,0.12)',
                border: '1px solid rgba(239,68,68,0.3)',
                color: '#ef4444',
                fontSize: 12,
                marginBottom: 10,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <ShieldAlert size={14} />
              <span>{errorMsg}</span>
            </div>
          )}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {caps?.platform === 'android-native' && !caps.permissionsGranted && (
              <button type="button" className="vmn-btn vmn-btn-primary" onClick={handleRequestPermissions}>
                Grant Bluetooth Permissions
              </button>
            )}
            <button
              type="button"
              className="vmn-btn vmn-btn-primary"
              disabled={!caps?.canScan || scanning}
              onClick={handleDiscover}
            >
              <BluetoothSearching size={15} />
              {scanning ? 'Scanning Nearby...' : 'Discover Nearby Devices'}
            </button>

            <button
              type="button"
              className={`vmn-btn ${advertising ? 'vmn-btn-danger' : 'vmn-btn-ghost'}`}
              disabled={!caps?.supported || !caps?.enabled}
              onClick={handleToggleAdvertising}
              title={
                caps?.canAdvertise
                  ? 'Advertise VMN service and username'
                  : 'Requires Android APK or Desktop Native Bridge'
              }
            >
              <Radio size={15} />
              {advertising ? 'Stop Advertising' : 'Become Discoverable'}
            </button>

            <button
              type="button"
              className="vmn-btn vmn-btn-ghost"
              onClick={() => setShowHistory((v) => !v)}
            >
              <History size={15} />
              History ({history.length})
            </button>
          </div>
        </div>

        {/* Preserved Wi-Fi Direct Card */}
        <div className="vmn-card">
          <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Wifi size={17} /> Native Android Wi-Fi Direct
          </h3>
          <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
            {wifiStatus.supported
              ? `Wi-Fi Direct ${wifiStatus.enabled ? 'Ready' : 'Disabled'}`
              : 'Wi-Fi Direct (Wi-Fi P2P) is only available in the AirDial Android APK. In browsers, use Bluetooth (BLE) on the left or Internet WebRTC calling/chat.'}
          </p>
          {wifiStatus.supported && (
            <button
              type="button"
              className="vmn-btn vmn-btn-primary"
              onClick={onDiscoverWifiPeers}
            >
              Discover Wi-Fi Direct Peers ({wifiPeers.length})
            </button>
          )}
        </div>
      </div>

      {/* Pairing & Consent Approvals */}
      {approvals.length > 0 && (
        <div className="vmn-card" style={{ borderColor: 'rgba(245,158,11,0.5)' }}>
          <h3 style={{ marginTop: 0, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldCheck size={17} color="#f59e0b" />
            Pairing &amp; Connection Approval Required
          </h3>
          {approvals.map((req) => (
            <div
              key={req.address}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
                flexWrap: 'wrap',
                padding: '10px 0',
                borderTop: '1px solid var(--border)',
              }}
            >
              <div>
                <div style={{ fontWeight: 600 }}>
                  {req.deviceName} — <span style={{ color: 'var(--accent)' }}>@{req.claimedUsername}</span>
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  {req.deviceType} · SAS Verification Code:{' '}
                  <strong style={{ fontSize: 15, letterSpacing: 2, color: 'var(--text-primary)' }}>
                    {req.sasCode}
                  </strong>{' '}
                  — Compare this code on both screens (never type it).
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="vmn-btn vmn-btn-primary"
                  onClick={() => bluetoothService.approvePeerConnection(req.address)}
                >
                  <CheckCircle2 size={15} /> Match
                </button>
                <button
                  type="button"
                  className="vmn-btn vmn-btn-danger"
                  onClick={() => bluetoothService.rejectPeerConnection(req.address)}
                >
                  <XCircle size={15} /> Doesn&apos;t match
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Connected Devices */}
      <div className="vmn-card">
        <h3 style={{ marginTop: 0, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
          <BluetoothConnected size={17} color="#10b981" />
          Connected Devices ({connectedPeers.length})
        </h3>
        {connectedPeers.length === 0 ? (
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 0 }}>
            No active Bluetooth connections.
          </p>
        ) : (
          connectedPeers.map((p) => {
            const rssi = renderRssiLabel(p.rssi);
            return (
              <div
                key={p.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                  flexWrap: 'wrap',
                  padding: '10px 0',
                  borderTop: '1px solid var(--border)',
                }}
              >
                <div>
                  <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <DeviceTypeIcon deviceType={p.deviceType} />
                    <span>{p.name}</span>
                    {p.vmnUsername && (
                      <span style={{ color: 'var(--accent)', fontWeight: 500 }}>— @{p.vmnUsername}</span>
                    )}
                    <span
                      className="vmn-badge"
                      style={{
                        background: p.authenticated ? 'rgba(16,185,129,0.16)' : 'rgba(245,158,11,0.16)',
                        color: p.authenticated ? '#10b981' : '#f59e0b',
                      }}
                    >
                      {p.authenticated ? 'Encrypted & Authenticated' : 'Awaiting Approval'}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {p.deviceType || 'Bluetooth Device'} · {p.id} · Signal: {rssi.label}
                    {p.sasCode ? ` · SAS: ${p.sasCode}` : ''}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {p.authenticated && p.vmnId && (
                    <button
                      type="button"
                      className="vmn-btn vmn-btn-primary"
                      onClick={() => onOpenBluetoothChat(p.vmnId!)}
                    >
                      <MessageSquare size={15} /> Message
                    </button>
                  )}
                  <button
                    type="button"
                    className="vmn-btn vmn-btn-ghost"
                    onClick={() => handleDisconnect(p.id)}
                  >
                    <Unlink size={15} /> Disconnect
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Available Devices */}
      <div className="vmn-card">
        <h3 style={{ marginTop: 0, fontSize: 15 }}>
          Available Nearby Devices ({availablePeers.length})
        </h3>
        {availablePeers.length === 0 ? (
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 0 }}>
            No nearby Bluetooth devices discovered yet. Click <strong>Discover Nearby Devices</strong> to scan real nearby hardware.
          </p>
        ) : (
          availablePeers.map((p) => {
            const rssi = renderRssiLabel(p.rssi);
            const isConnecting = connectingId === p.id;
            const isPairing = pairingId === p.id;
            return (
              <div
                key={p.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                  flexWrap: 'wrap',
                  padding: '10px 0',
                  borderTop: '1px solid var(--border)',
                }}
              >
                <div>
                  <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <DeviceTypeIcon deviceType={p.deviceType} />
                    <span>{p.name}</span>
                    {p.vmnUsername ? (
                      <span style={{ color: 'var(--accent)', fontWeight: 500 }}>— @{p.vmnUsername}</span>
                    ) : (
                      <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>— Available</span>
                    )}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 2 }}>
                    <span>{p.deviceType || 'Bluetooth Device'}</span>
                    <span>· {p.paired ? 'Paired' : 'Not paired'}</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                      <Signal size={12} /> {rssi.label}
                    </span>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {caps?.platform === 'android-native' && !p.paired && (
                    <button
                      type="button"
                      className="vmn-btn vmn-btn-ghost"
                      disabled={isPairing}
                      onClick={() => handlePair(p.id)}
                    >
                      {isPairing ? 'Pairing...' : 'Pair'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="vmn-btn vmn-btn-primary"
                    disabled={isConnecting}
                    onClick={() => handleConnect(p)}
                  >
                    <Link2 size={15} />
                    {isConnecting ? 'Connecting...' : 'Connect'}
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Connection History */}
      {showHistory && (
        <div className="vmn-card">
          <h3 style={{ marginTop: 0, fontSize: 15 }}>Bluetooth Connection History</h3>
          {history.length === 0 ? (
            <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 0 }}>
              No Bluetooth connection events recorded yet.
            </p>
          ) : (
            history.slice(0, 20).map((item) => (
              <div
                key={item.id}
                style={{
                  fontSize: 12,
                  padding: '6px 0',
                  borderTop: '1px solid var(--border)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <span>
                  <strong>{item.deviceName}</strong>
                  {item.vmnUsername ? ` (@${item.vmnUsername})` : ''} — {item.event.toUpperCase()}
                  {item.detail ? `: ${item.detail}` : ''}
                </span>
                <span style={{ color: 'var(--text-muted)' }}>
                  {new Date(item.timestamp).toLocaleTimeString()}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};

