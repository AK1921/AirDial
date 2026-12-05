import {
  BluetoothConnectionHistoryItem,
  BluetoothPendingApproval,
  NearbyPeer,
} from '../types/vmn';
import {
  BluetoothHandshakePayload,
  EncryptedBluetoothFrame,
  EphemeralKeyPair,
  buildHandshakePayload,
  decryptBluetoothPayload,
  encryptBluetoothPayload,
  generateEphemeralKeyPair,
  verifyAndDeriveSession,
} from './bluetoothCrypto';
import {
  VmnBluetoothNative,
  isAndroidNative,
  isWebBluetoothSupported,
} from './capacitorBridge';
import {
  computeRotatingEphemeralId,
  getOrCreateLocalIdentity,
} from './localIdentity';

export const VMN_BT_SERVICE_UUID = '8a4d2c10-6b1a-4b88-9c33-112233445566';
export const VMN_BT_CHAR_HANDSHAKE = '8a4d2c11-6b1a-4b88-9c33-112233445566';
export const VMN_BT_CHAR_TX = '8a4d2c12-6b1a-4b88-9c33-112233445566';
export const VMN_BT_CHAR_RX = '8a4d2c13-6b1a-4b88-9c33-112233445566';

const HISTORY_STORAGE_KEY = 'vmn_bt_history';
const DESKTOP_BRIDGE_URL = 'ws://127.0.0.1:17420';

export interface BluetoothCapabilities {
  platform: 'android-native' | 'web-bluetooth' | 'desktop-bridge' | 'unsupported';
  supported: boolean;
  enabled: boolean;
  canScan: boolean;
  canAdvertise: boolean;
  canClassicRfcomm: boolean;
  permissionsGranted: boolean;
  adapterName?: string;
  advertising: boolean;
  reason: string;
}

interface WebGattConnection {
  device: BluetoothDeviceLike;
  server: BluetoothRemoteGATTServerLike;
  handshakeChar: BluetoothRemoteGATTCharacteristicLike;
  txChar: BluetoothRemoteGATTCharacteristicLike;
  rxChar: BluetoothRemoteGATTCharacteristicLike;
  rxBuffer: string;
}

interface BluetoothDeviceLike {
  id: string;
  name?: string;
  gatt?: BluetoothRemoteGATTServerLike;
  addEventListener: (type: string, listener: () => void) => void;
}

interface BluetoothRemoteGATTServerLike {
  connected: boolean;
  connect: () => Promise<BluetoothRemoteGATTServerLike>;
  disconnect: () => void;
  getPrimaryService: (uuid: string) => Promise<BluetoothRemoteGATTServiceLike>;
}

interface BluetoothRemoteGATTServiceLike {
  getCharacteristic: (uuid: string) => Promise<BluetoothRemoteGATTCharacteristicLike>;
}

interface BluetoothRemoteGATTCharacteristicLike {
  value?: DataView;
  readValue: () => Promise<DataView>;
  writeValue: (value: BufferSource) => Promise<void>;
  startNotifications: () => Promise<BluetoothRemoteGATTCharacteristicLike>;
  addEventListener: (
    type: string,
    listener: (ev: { target: BluetoothRemoteGATTCharacteristicLike }) => void
  ) => void;
}

interface PeerSession {
  address: string;
  sessionKey: CryptoKey;
  sasCode: string;
  remoteVmnId: string;
  remoteUsername: string;
  remoteDisplayName: string;
  approved: boolean;
}

export interface IncomingBluetoothMessage {
  messageId: string;
  senderVmnId: string;
  senderUsername: string;
  text: string;
  receivedAt: string;
}

type StateListener = () => void;
type MessageListener = (msg: IncomingBluetoothMessage) => void;

export class VmnBluetoothManager {
  private peers = new Map<string, NearbyPeer>();
  private sessions = new Map<string, PeerSession>();
  private vmnIdToAddress = new Map<string, string>();
  private webGattConns = new Map<string, WebGattConnection>();
  private pendingApprovals = new Map<string, BluetoothPendingApproval>();
  private pendingAcks = new Map<string, (ok: boolean) => void>();
  private seenNonces = new Set<string>();
  private seenMessageIds = new Set<string>();
  private history: BluetoothConnectionHistoryItem[] = [];

  private localUser: { vmnId: string; username: string; displayName: string } | null = null;
  private localKeyPair: EphemeralKeyPair | null = null;
  private advertising = false;
  private scanning = false;
  private nativeListenersAttached = false;

  private bridgeWs: WebSocket | null = null;
  private bridgeConnected = false;

  private stateListeners = new Set<StateListener>();
  private messageListeners = new Set<MessageListener>();

  constructor() {
    this.loadHistory();
  }

  subscribe(listener: StateListener): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  onMessage(listener: MessageListener): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  private emitState() {
    this.stateListeners.forEach((fn) => fn());
  }

  private loadHistory() {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) this.history = parsed.slice(0, 50);
      }
    } catch {
      this.history = [];
    }
  }

  private recordHistory(item: Omit<BluetoothConnectionHistoryItem, 'id' | 'timestamp'>) {
    const entry: BluetoothConnectionHistoryItem = {
      ...item,
      id: `BTH-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
    };
    this.history = [entry, ...this.history].slice(0, 50);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(this.history));
      }
    } catch {
      // Ignore storage quota errors
    }
    this.emitState();
  }

  setLocalIdentity(user: { vmnId: string; username: string; displayName: string } | null) {
    this.localUser = user;
  }

  getPeers(): NearbyPeer[] {
    return Array.from(this.peers.values());
  }

  getConnectedPeers(): NearbyPeer[] {
    return this.getPeers().filter((p) => p.connected);
  }

  getPendingApprovals(): BluetoothPendingApproval[] {
    return Array.from(this.pendingApprovals.values());
  }

  getHistory(): BluetoothConnectionHistoryItem[] {
    return this.history;
  }

  isAdvertising(): boolean {
    return this.advertising;
  }

  isScanning(): boolean {
    return this.scanning;
  }

  getConnectedAddressForVmnId(vmnId: string): string | null {
    const addr = this.vmnIdToAddress.get(vmnId);
    if (!addr) return null;
    const session = this.sessions.get(addr);
    const peer = this.peers.get(addr);
    if (session?.approved && peer?.connected) return addr;
    return null;
  }

  private async ensureLocalKeyPair(): Promise<EphemeralKeyPair> {
    if (!this.localKeyPair) {
      this.localKeyPair = await generateEphemeralKeyPair();
    }
    return this.localKeyPair;
  }

  private async buildLocalHandshakeString(): Promise<string> {
    const kp = await this.ensureLocalKeyPair();
    const u = this.localUser || {
      vmnId: 'anonymous',
      username: 'guest',
      displayName: 'VMN Device',
    };
    const deviceType = isAndroidNative() ? 'Android' : 'Laptop / Web';
    return JSON.stringify(
      buildHandshakePayload({
        vmnId: u.vmnId,
        username: u.username,
        displayName: u.displayName,
        deviceType,
        keyPair: kp,
      })
    );
  }

  async probeDesktopBridge(timeoutMs = 600): Promise<boolean> {
    if (isAndroidNative() || typeof WebSocket === 'undefined') return false;
    if (this.bridgeWs && this.bridgeWs.readyState === WebSocket.OPEN) return true;
    return new Promise((resolve) => {
      try {
        const ws = new WebSocket(DESKTOP_BRIDGE_URL);
        const timer = setTimeout(() => {
          try {
            ws.close();
          } catch {
            // ignore
          }
          resolve(false);
        }, timeoutMs);
        ws.onopen = () => {
          clearTimeout(timer);
          this.bridgeWs = ws;
          this.bridgeConnected = true;
          this.attachBridgeListeners(ws);
          resolve(true);
        };
        ws.onerror = () => {
          clearTimeout(timer);
          resolve(false);
        };
      } catch {
        resolve(false);
      }
    });
  }

  private attachBridgeListeners(ws: WebSocket) {
    ws.onmessage = async (ev) => {
      try {
        const data = JSON.parse(String(ev.data || '{}'));
        if (data.type === 'peerFound' && data.peer) {
          this.upsertPeer({ ...data.peer, transport: 'bluetooth', transportMode: 'desktop-bridge' });
        } else if (data.type === 'frameReceived' && data.address && data.payload) {
          await this.handleIncomingFrame(data.address, data.channel || 'data', data.payload);
        } else if (data.type === 'peerDisconnected' && data.address) {
          this.handlePeerDisconnected(data.address, data.reason || 'Bridge peer disconnected');
        }
      } catch {
        // Ignore malformed bridge messages
      }
    };
    ws.onclose = () => {
      this.bridgeConnected = false;
      this.bridgeWs = null;
      this.emitState();
    };
  }

  async getCapabilities(): Promise<BluetoothCapabilities> {
    if (isAndroidNative()) {
      await this.attachNativeListeners();
      const res = await VmnBluetoothNative.checkAvailability();
      this.advertising = Boolean(res.advertising);
      return {
        platform: 'android-native',
        supported: res.supported,
        enabled: res.enabled,
        canScan: res.supported && res.enabled,
        canAdvertise: Boolean(res.canAdvertise),
        canClassicRfcomm: res.supported && res.enabled,
        permissionsGranted: Boolean(res.permissionsGranted),
        adapterName: res.adapterName,
        advertising: this.advertising,
        reason:
          res.reason ||
          (res.enabled ? 'Native Android BLE & Classic Bluetooth ready.' : 'Bluetooth is disabled.'),
      };
    }

    const hasBridge = await this.probeDesktopBridge();
    if (hasBridge) {
      return {
        platform: 'desktop-bridge',
        supported: true,
        enabled: true,
        canScan: true,
        canAdvertise: true,
        canClassicRfcomm: true,
        permissionsGranted: true,
        advertising: this.advertising,
        reason: 'Desktop Native Bluetooth Bridge connected (BLE Advertising + GATT + Classic ready).',
      };
    }

    if (isWebBluetoothSupported()) {
      return {
        platform: 'web-bluetooth',
        supported: true,
        enabled: true,
        canScan: true,
        canAdvertise: false,
        canClassicRfcomm: false,
        permissionsGranted: true,
        advertising: false,
        reason:
          'Web Bluetooth (BLE Central) ready. Browsers can scan & connect to Android/Bridge advertisers, but cannot advertise as a BLE Peripheral without the Desktop Native Bridge.',
      };
    }

    return {
      platform: 'unsupported',
      supported: false,
      enabled: false,
      canScan: false,
      canAdvertise: false,
      canClassicRfcomm: false,
      permissionsGranted: false,
      advertising: false,
      reason:
        'Web Bluetooth is not supported in this browser. Use Chrome/Edge on Windows/Android, or install the AirDial Android APK.',
    };
  }

  async requestPermissions(): Promise<{ granted: boolean; reason?: string }> {
    if (isAndroidNative()) {
      return VmnBluetoothNative.requestBluetoothPermissions();
    }
    if (isWebBluetoothSupported()) {
      return { granted: true };
    }
    return { granted: false, reason: 'Web Bluetooth unsupported in this browser' };
  }

  private async attachNativeListeners() {
    if (this.nativeListenersAttached || !isAndroidNative()) return;
    this.nativeListenersAttached = true;

    await VmnBluetoothNative.addListener('peerFound', (data) => {
      const peer = data as unknown as NearbyPeer;
      if (peer?.id) {
        this.upsertPeer(peer);
      }
    });

    await VmnBluetoothNative.addListener('connectionStateChanged', async (data) => {
      const addr = String(data.address || '');
      const connected = Boolean(data.connected);
      if (!addr) return;
      const existing = this.peers.get(addr);
      if (existing) {
        existing.connected = connected;
        this.peers.set(addr, { ...existing });
      } else {
        this.upsertPeer({
          id: addr,
          name: String(data.name || 'Bluetooth Device'),
          transport: 'bluetooth',
          connected,
        });
      }
      if (connected && data.role === 'server') {
        const hs = await this.buildLocalHandshakeString();
        try {
          await VmnBluetoothNative.sendFrame({ address: addr, channel: 'handshake', payload: hs });
        } catch {
          // Client may read characteristic directly
        }
      }
      this.emitState();
    });

    await VmnBluetoothNative.addListener('frameReceived', async (data) => {
      const addr = String(data.address || '');
      const channel = String(data.channel || 'data');
      const payload = String(data.payload || '');
      if (addr && payload) {
        await this.handleIncomingFrame(addr, channel, payload);
      }
    });

    await VmnBluetoothNative.addListener('peerDisconnected', (data) => {
      const addr = String(data.address || '');
      if (addr) {
        this.handlePeerDisconnected(addr, String(data.reason || 'Disconnected'));
      }
    });

    await VmnBluetoothNative.addListener('advertisingStateChanged', (data) => {
      this.advertising = Boolean(data.advertising);
      this.emitState();
    });
  }

  private upsertPeer(peer: NearbyPeer) {
    const prev = this.peers.get(peer.id);
    const session = this.sessions.get(peer.id);
    const merged: NearbyPeer = {
      ...prev,
      ...peer,
      vmnUsername: peer.vmnUsername || session?.remoteUsername || prev?.vmnUsername,
      vmnId: peer.vmnId || session?.remoteVmnId || prev?.vmnId,
      authenticated: Boolean(session?.approved),
      sasCode: session?.sasCode,
      lastSeenAt: new Date().toISOString(),
    };
    this.peers.set(peer.id, merged);
    this.emitState();
  }

  async discoverNearbyDevices(airDialOnly = true): Promise<NearbyPeer[]> {
    this.scanning = true;
    this.emitState();

    try {
      if (isAndroidNative()) {
        await this.attachNativeListeners();
        const perm = await VmnBluetoothNative.requestBluetoothPermissions();
        if (!perm.granted) {
          throw new Error(perm.reason || 'Bluetooth permission denied');
        }
        const res = await VmnBluetoothNative.startDiscovery({ durationMs: 8000 });
        for (const p of res.peers || []) {
          this.upsertPeer(p);
        }
        return this.getPeers();
      }

      if (this.bridgeConnected && this.bridgeWs) {
        this.bridgeWs.send(JSON.stringify({ type: 'startDiscovery' }));
        return this.getPeers();
      }

      if (!isWebBluetoothSupported()) {
        throw new Error('Web Bluetooth is not supported in this browser (use Chrome or Edge).');
      }

      const bt = (navigator as unknown as {
        bluetooth: {
          requestDevice: (opts: {
            acceptAllDevices?: boolean;
            filters?: Array<{ services: string[] }>;
            optionalServices?: string[];
          }) => Promise<BluetoothDeviceLike>;
        };
      }).bluetooth;

      const device = await bt.requestDevice(
        airDialOnly
          ? {
              filters: [{ services: [VMN_BT_SERVICE_UUID] }],
              optionalServices: [VMN_BT_SERVICE_UUID, 'generic_access', 'device_information'],
            }
          : {
              acceptAllDevices: true,
              optionalServices: [VMN_BT_SERVICE_UUID, 'generic_access', 'device_information'],
            }
      );

      const peer: NearbyPeer = {
        id: device.id,
        name: device.name || 'Unknown BLE Device',
        deviceType: 'BLE Device',
        transport: 'bluetooth',
        transportMode: 'ble',
        connected: Boolean(device.gatt?.connected),
        paired: false,
      };
      this.upsertPeer(peer);
      // Store device reference for immediate connect
      this.webDeviceCache.set(device.id, device);
      return this.getPeers();
    } finally {
      this.scanning = false;
      this.emitState();
    }
  }

  private webDeviceCache = new Map<string, BluetoothDeviceLike>();

  async startAdvertising(customDisplayName?: string): Promise<void> {
    const identity = await getOrCreateLocalIdentity();
    const ephemeralId = await computeRotatingEphemeralId(identity.fingerprint);
    const displayLabel = customDisplayName?.trim() || undefined;
    const hs = await this.buildLocalHandshakeString();

    if (isAndroidNative()) {
      await this.attachNativeListeners();
      const perm = await VmnBluetoothNative.requestBluetoothPermissions();
      if (!perm.granted) {
        throw new Error(perm.reason || 'Bluetooth advertise permission denied');
      }
      await VmnBluetoothNative.startAdvertising({
        ephemeralId,
        displayLabel,
        handshakePayload: hs,
      });
      this.advertising = true;
      this.emitState();
      return;
    }

    if (this.bridgeConnected && this.bridgeWs) {
      this.bridgeWs.send(
        JSON.stringify({
          type: 'startAdvertising',
          ephemeralId,
          displayLabel,
          handshakePayload: hs,
        })
      );
      this.advertising = true;
      this.emitState();
      return;
    }

    throw new Error(
      'Browser Web Bluetooth cannot advertise as a BLE Peripheral. Use the AirDial Android app or start the local Desktop Native Bridge.'
    );
  }

  async stopAdvertising(): Promise<void> {
    if (isAndroidNative()) {
      await VmnBluetoothNative.stopAdvertising();
    } else if (this.bridgeConnected && this.bridgeWs) {
      this.bridgeWs.send(JSON.stringify({ type: 'stopAdvertising' }));
    }
    this.advertising = false;
    this.emitState();
  }

  async pairDevice(address: string): Promise<boolean> {
    if (!isAndroidNative()) {
      throw new Error('OS-level Bluetooth pairing is handled automatically by Windows/Browser during GATT connect.');
    }
    const res = await VmnBluetoothNative.pairPeer({ address });
    const peer = this.peers.get(address);
    if (peer) {
      peer.paired = res.paired;
      this.peers.set(address, { ...peer });
    }
    this.recordHistory({
      address,
      deviceName: peer?.name || address,
      vmnUsername: peer?.vmnUsername,
      event: res.paired ? 'paired' : 'error',
      detail: res.paired ? 'OS Bluetooth pairing completed' : 'Pairing declined or failed',
    });
    return res.paired;
  }

  async connectToPeer(address: string, mode: 'ble' | 'classic' = 'ble'): Promise<void> {
    const peer = this.peers.get(address);
    const hs = await this.buildLocalHandshakeString();

    if (isAndroidNative()) {
      await this.attachNativeListeners();
      await VmnBluetoothNative.connectPeer({ address, mode });
      if (peer) {
        peer.connected = true;
        this.peers.set(address, { ...peer });
      }
      await VmnBluetoothNative.sendFrame({ address, channel: 'handshake', payload: hs });
      this.recordHistory({
        address,
        deviceName: peer?.name || address,
        vmnUsername: peer?.vmnUsername,
        event: 'connected',
        detail: `Connected via Android ${mode.toUpperCase()} — awaiting handshake approval`,
      });
      this.emitState();
      return;
    }

    if (this.bridgeConnected && this.bridgeWs) {
      this.bridgeWs.send(
        JSON.stringify({ type: 'connectPeer', address, handshakePayload: hs })
      );
      return;
    }

    // Web Bluetooth GATT Client
    const device = this.webDeviceCache.get(address);
    if (!device || !device.gatt) {
      throw new Error('Selected device does not support Web Bluetooth GATT');
    }

    device.addEventListener('gattserverdisconnected', () => {
      this.handlePeerDisconnected(address, 'GATT server disconnected unexpectedly');
    });

    const server = await device.gatt.connect();
    let service: BluetoothRemoteGATTServiceLike;
    try {
      service = await server.getPrimaryService(VMN_BT_SERVICE_UUID);
    } catch {
      server.disconnect();
      throw new Error(
        `"${device.name || 'Device'}" does not expose the VMN Bluetooth service. Ensure the peer enabled "Become Discoverable" inside AirDial.`
      );
    }

    const handshakeChar = await service.getCharacteristic(VMN_BT_CHAR_HANDSHAKE);
    const txChar = await service.getCharacteristic(VMN_BT_CHAR_TX);
    const rxChar = await service.getCharacteristic(VMN_BT_CHAR_RX);

    const conn: WebGattConnection = {
      device,
      server,
      handshakeChar,
      txChar,
      rxChar,
      rxBuffer: '',
    };
    this.webGattConns.set(address, conn);

    await rxChar.startNotifications();
    rxChar.addEventListener('characteristicvaluechanged', (ev) => {
      const dv = ev.target.value;
      if (!dv) return;
      const chunk = new TextDecoder().decode(dv.buffer);
      conn.rxBuffer += chunk;
      while (true) {
        const idx = conn.rxBuffer.indexOf('\n');
        if (idx < 0) break;
        const line = conn.rxBuffer.slice(0, idx).trim();
        conn.rxBuffer = conn.rxBuffer.slice(idx + 1);
        if (line) {
          void this.handleIncomingFrame(address, 'data', line);
        }
      }
    });

    if (peer) {
      peer.connected = true;
      this.peers.set(address, { ...peer });
    }

    // Read server's handshake characteristic and write ours
    try {
      const remoteVal = await handshakeChar.readValue();
      const remoteStr = new TextDecoder().decode(remoteVal.buffer).trim();
      if (remoteStr && remoteStr !== '{}') {
        await this.handleIncomingFrame(address, 'handshake', remoteStr);
      }
    } catch {
      // Server may push handshake via notification instead
    }

    await this.writeWebGattChunked(handshakeChar, `${hs}\n`);
    this.recordHistory({
      address,
      deviceName: device.name || address,
      event: 'connected',
      detail: 'Web Bluetooth GATT connected — verifying identity',
    });
    this.emitState();
  }

  private async writeWebGattChunked(
    char: BluetoothRemoteGATTCharacteristicLike,
    text: string
  ): Promise<void> {
    const bytes = new TextEncoder().encode(text);
    const chunkSize = 20;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const slice = bytes.slice(i, i + chunkSize);
      await char.writeValue(slice);
    }
  }

  async disconnectPeer(address: string): Promise<void> {
    if (isAndroidNative()) {
      await VmnBluetoothNative.disconnectPeer({ address });
    } else if (this.bridgeConnected && this.bridgeWs) {
      this.bridgeWs.send(JSON.stringify({ type: 'disconnectPeer', address }));
    } else {
      const conn = this.webGattConns.get(address);
      if (conn?.server.connected) {
        conn.server.disconnect();
      }
      this.webGattConns.delete(address);
    }
    this.handlePeerDisconnected(address, 'Disconnected by user');
  }

  private handlePeerDisconnected(address: string, reason: string) {
    const peer = this.peers.get(address);
    if (peer) {
      peer.connected = false;
      peer.authenticated = false;
      this.peers.set(address, { ...peer });
    }
    const session = this.sessions.get(address);
    if (session) {
      this.vmnIdToAddress.delete(session.remoteVmnId);
      this.sessions.delete(address);
    }
    this.pendingApprovals.delete(address);
    this.webGattConns.delete(address);
    this.recordHistory({
      address,
      deviceName: peer?.name || address,
      vmnUsername: peer?.vmnUsername,
      vmnId: peer?.vmnId,
      event: 'disconnected',
      detail: reason,
    });
    this.emitState();
  }

  private async handleIncomingFrame(address: string, channel: string, rawPayload: string) {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawPayload);
    } catch {
      return;
    }

    if (parsed.kind === 'vmn-bt-handshake' || channel === 'handshake') {
      const remote = parsed as unknown as BluetoothHandshakePayload;
      const kp = await this.ensureLocalKeyPair();
      const { sessionKey, sasCode } = await verifyAndDeriveSession({
        localKeyPair: kp,
        remote,
        seenNonces: this.seenNonces,
      });

      const session: PeerSession = {
        address,
        sessionKey,
        sasCode,
        remoteVmnId: remote.vmnId,
        remoteUsername: remote.username,
        remoteDisplayName: remote.displayName,
        approved: false,
      };
      this.sessions.set(address, session);
      this.vmnIdToAddress.set(remote.vmnId, address);

      const peer = this.peers.get(address);
      if (peer) {
        peer.vmnId = remote.vmnId;
        peer.vmnUsername = remote.username;
        peer.deviceType = remote.deviceType || peer.deviceType;
        peer.sasCode = sasCode;
        this.peers.set(address, { ...peer });
      }

      // Require explicit user consent before enabling encrypted messaging
      this.pendingApprovals.set(address, {
        address,
        deviceName: peer?.name || 'Bluetooth Device',
        claimedUsername: remote.username,
        claimedVmnId: remote.vmnId,
        deviceType: remote.deviceType || 'Unknown',
        sasCode,
        role: 'responder',
        receivedAt: new Date().toISOString(),
      });
      this.emitState();
      return;
    }

    const session = this.sessions.get(address);
    if (!session || !session.approved) {
      // Drop unauthenticated frames
      return;
    }

    const frame = parsed as unknown as EncryptedBluetoothFrame;
    if (frame.kind === 'vmn-bt-ack' && frame.messageId) {
      try {
        const plain = await decryptBluetoothPayload(session.sessionKey, frame.iv, frame.ct);
        if (plain === `ACK:${frame.messageId}`) {
          const resolver = this.pendingAcks.get(frame.messageId);
          if (resolver) {
            this.pendingAcks.delete(frame.messageId);
            resolver(true);
          }
        }
      } catch {
        // Tampered ACK ignored
      }
      return;
    }

    if (frame.kind === 'vmn-bt-msg' && frame.messageId) {
      if (this.seenMessageIds.has(frame.messageId)) {
        // Still re-send ACK for idempotency
        await this.sendAckFrame(address, session.sessionKey, frame.messageId);
        return;
      }
      const text = await decryptBluetoothPayload(session.sessionKey, frame.iv, frame.ct);
      this.seenMessageIds.add(frame.messageId);
      await this.sendAckFrame(address, session.sessionKey, frame.messageId);

      const msg: IncomingBluetoothMessage = {
        messageId: frame.messageId,
        senderVmnId: session.remoteVmnId,
        senderUsername: session.remoteUsername,
        text,
        receivedAt: new Date().toISOString(),
      };
      this.messageListeners.forEach((fn) => fn(msg));
    }
  }

  async approvePeerConnection(address: string): Promise<void> {
    const session = this.sessions.get(address);
    if (session) {
      session.approved = true;
      this.sessions.set(address, session);
    }
    this.pendingApprovals.delete(address);
    const peer = this.peers.get(address);
    if (peer) {
      peer.authenticated = true;
      this.peers.set(address, { ...peer });
    }
    this.recordHistory({
      address,
      deviceName: peer?.name || address,
      vmnUsername: session?.remoteUsername,
      vmnId: session?.remoteVmnId,
      event: 'connected',
      detail: `Authenticated & approved (SAS ${session?.sasCode || ''})`,
    });
    this.emitState();
  }

  async rejectPeerConnection(address: string): Promise<void> {
    const peer = this.peers.get(address);
    const session = this.sessions.get(address);
    this.pendingApprovals.delete(address);
    this.recordHistory({
      address,
      deviceName: peer?.name || address,
      vmnUsername: session?.remoteUsername,
      event: 'rejected',
      detail: 'Connection rejected by user',
    });
    await this.disconnectPeer(address);
  }

  private async sendAckFrame(address: string, sessionKey: CryptoKey, messageId: string) {
    const enc = await encryptBluetoothPayload(sessionKey, `ACK:${messageId}`);
    const frame: EncryptedBluetoothFrame = {
      kind: 'vmn-bt-ack',
      messageId,
      iv: enc.iv,
      ct: enc.ct,
      ts: Date.now(),
    };
    await this.transmitRawFrame(address, 'data', JSON.stringify(frame));
  }

  private async transmitRawFrame(
    address: string,
    channel: 'handshake' | 'data',
    payload: string
  ): Promise<void> {
    if (isAndroidNative()) {
      await VmnBluetoothNative.sendFrame({ address, channel, payload });
      return;
    }
    if (this.bridgeConnected && this.bridgeWs) {
      this.bridgeWs.send(JSON.stringify({ type: 'sendFrame', address, channel, payload }));
      return;
    }
    const conn = this.webGattConns.get(address);
    if (!conn || !conn.server.connected) {
      throw new Error('Bluetooth GATT connection is closed');
    }
    const targetChar = channel === 'handshake' ? conn.handshakeChar : conn.txChar;
    await this.writeWebGattChunked(targetChar, `${payload}\n`);
  }

  async sendEncryptedMessage(
    address: string,
    messageId: string,
    text: string
  ): Promise<{ delivered: boolean }> {
    const session = this.sessions.get(address);
    if (!session || !session.approved) {
      throw new Error('Bluetooth peer is not authenticated/approved');
    }
    const enc = await encryptBluetoothPayload(session.sessionKey, text);
    const frame: EncryptedBluetoothFrame = {
      kind: 'vmn-bt-msg',
      messageId,
      iv: enc.iv,
      ct: enc.ct,
      ts: Date.now(),
    };

    const ackPromise = new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingAcks.delete(messageId);
        resolve(false);
      }, 8000);
      this.pendingAcks.set(messageId, (ok) => {
        clearTimeout(timer);
        resolve(ok);
      });
    });

    await this.transmitRawFrame(address, 'data', JSON.stringify(frame));
    const delivered = await ackPromise;
    return { delivered };
  }
}

export const bluetoothService = new VmnBluetoothManager();

