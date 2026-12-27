import { Capacitor, registerPlugin } from '@capacitor/core';
import { NearbyPeer } from '../types/vmn';

interface VmnCallPluginInterface {
  showIncomingCall(opts: {
    callId: string;
    callerName: string;
    callerVmnId: string;
    callType: 'audio' | 'video';
  }): Promise<void>;
  endNativeCall(opts: { callId: string }): Promise<void>;
  getFcmToken(): Promise<{ token: string }>;
  getAudioRoutes(): Promise<{ routes: Array<'earpiece' | 'speaker' | 'bluetooth' | 'wired'>; activeRoute: string }>;
  setAudioRoute(opts: { route: 'earpiece' | 'speaker' | 'bluetooth' | 'wired' }): Promise<{ activeRoute: string }>;
  isPipSupported(): Promise<{ supported: boolean }>;
  enterPip(): Promise<{ entered: boolean }>;
}

interface VmnBluetoothPluginInterface {
  checkAvailability(): Promise<{
    supported: boolean;
    enabled: boolean;
    canAdvertise?: boolean;
    permissionsGranted?: boolean;
    adapterName?: string;
    advertising?: boolean;
    reason?: string;
  }>;
  requestBluetoothPermissions(): Promise<{ granted: boolean; reason?: string }>;
  startDiscovery(opts?: { durationMs?: number }): Promise<{ peers: NearbyPeer[] }>;
  stopDiscovery(): Promise<{ stopped: boolean }>;
  startAdvertising(opts: {
    ephemeralId: string;
    displayLabel?: string;
    username?: string;
    handshakePayload: string;
  }): Promise<{
    advertising: boolean;
    ephemeralId?: string;
  }>;
  stopAdvertising(): Promise<{ advertising: boolean }>;
  updateHandshakePayload(opts: { handshakePayload: string }): Promise<{ updated: boolean }>;
  pairPeer(opts: { address: string }): Promise<{ paired: boolean; address: string }>;
  connectPeer(opts: { address: string; mode?: 'ble' | 'classic' }): Promise<{
    connected: boolean;
    address?: string;
    mode?: string;
  }>;
  disconnectPeer(opts: { address: string }): Promise<{ disconnected: boolean }>;
  sendFrame(opts: { address: string; channel: 'handshake' | 'data'; payload: string }): Promise<{
    sent: boolean;
  }>;
  sendMessage?(opts: { address: string; messageId: string; payload: string }): Promise<{ ack: boolean }>;
  startVoiceExperiment(opts: { address: string }): Promise<{ supported: boolean; reason?: string }>;
  addListener(
    eventName: string,
    listenerFunc: (data: Record<string, unknown>) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

interface VmnWifiDirectPluginInterface {
  checkAvailability(): Promise<{ supported: boolean; enabled: boolean; reason?: string }>;
  discoverPeers(): Promise<{ peers: NearbyPeer[] }>;
  connectPeer(opts: { deviceAddress: string }): Promise<{ connected: boolean; groupOwnerIp?: string }>;
  sendMessage(opts: { ip: string; messageId: string; payload: string }): Promise<{ ack: boolean }>;
  startLocalAudioCall(opts: { ip: string }): Promise<{ active: boolean; reason?: string }>;
}

const VmnCallPlugin = registerPlugin<VmnCallPluginInterface>('VmnCall');
const VmnBluetoothPlugin = registerPlugin<VmnBluetoothPluginInterface>('VmnBluetooth');
const VmnWifiDirectPlugin = registerPlugin<VmnWifiDirectPluginInterface>('VmnWifiDirect');

export const VmnBluetoothNative = VmnBluetoothPlugin;

export const isAndroidNative = () =>
  Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

export const nativeCallBridge = {
  async showIncomingCall(opts: {
    callId: string;
    callerName: string;
    callerVmnId: string;
    callType: 'audio' | 'video';
  }) {
    if (!isAndroidNative()) return;
    await VmnCallPlugin.showIncomingCall(opts);
  },
  async endNativeCall(callId: string) {
    if (!isAndroidNative()) return;
    await VmnCallPlugin.endNativeCall({ callId });
  },
  async getFcmToken(): Promise<string> {
    if (!isAndroidNative()) return '';
    try {
      const res = await VmnCallPlugin.getFcmToken();
      return res.token || '';
    } catch {
      return '';
    }
  },
  async getAudioRoutes(): Promise<{
    routes: Array<'earpiece' | 'speaker' | 'bluetooth' | 'wired'>;
    activeRoute: string;
  }> {
    if (!isAndroidNative()) return { routes: [], activeRoute: 'default' };
    try {
      return await VmnCallPlugin.getAudioRoutes();
    } catch {
      return { routes: ['earpiece', 'speaker'], activeRoute: 'earpiece' };
    }
  },
  async setAudioRoute(route: 'earpiece' | 'speaker' | 'bluetooth' | 'wired'): Promise<string> {
    if (!isAndroidNative()) return 'default';
    const res = await VmnCallPlugin.setAudioRoute({ route });
    return res.activeRoute || route;
  },
  async isPipSupported(): Promise<boolean> {
    if (!isAndroidNative()) return false;
    try {
      const res = await VmnCallPlugin.isPipSupported();
      return Boolean(res.supported);
    } catch {
      return false;
    }
  },
  async enterPip(): Promise<boolean> {
    if (!isAndroidNative()) return false;
    try {
      const res = await VmnCallPlugin.enterPip();
      return Boolean(res.entered);
    } catch {
      return false;
    }
  },
};

export const isWebBluetoothSupported = () =>
  typeof navigator !== 'undefined' && 'bluetooth' in navigator;

export const bluetoothBridge = {
  async checkAvailability() {
    if (isAndroidNative()) {
      return VmnBluetoothPlugin.checkAvailability();
    }
    if (isWebBluetoothSupported()) {
      return {
        supported: true,
        enabled: true,
        reason: 'Browser Web Bluetooth (BLE Central) ready — scans nearby BLE devices.',
      };
    }
    return {
      supported: false,
      enabled: false,
      reason: 'Web Bluetooth is not supported in this browser (use Chrome or Edge).',
    };
  },
  async startDiscovery() {
    if (isAndroidNative()) {
      return VmnBluetoothPlugin.startDiscovery();
    }
    if (!isWebBluetoothSupported()) {
      return { peers: [] as NearbyPeer[] };
    }
    try {
      const bt = (navigator as unknown as {
        bluetooth: {
          requestDevice: (opts: {
            acceptAllDevices: boolean;
            optionalServices?: string[];
          }) => Promise<{ id: string; name?: string; gatt?: { connect: () => Promise<unknown>; connected?: boolean } }>;
        };
      }).bluetooth;
      const device = await bt.requestDevice({
        acceptAllDevices: true,
        optionalServices: ['generic_access', 'device_information'],
      });
      let connected = false;
      try {
        if (device.gatt) {
          await device.gatt.connect();
          connected = Boolean(device.gatt.connected);
        }
      } catch {
        connected = false;
      }
      return {
        peers: [
          {
            id: device.id,
            name: device.name || 'BLE Device',
            transport: 'bluetooth' as const,
            connected,
          },
        ],
      };
    } catch (err) {
      throw new Error(err instanceof Error ? err.message : 'Bluetooth scan cancelled');
    }
  },
  async connectPeer(address: string) {
    if (!isAndroidNative()) return { connected: false };
    return VmnBluetoothPlugin.connectPeer({ address });
  },
  async sendMessage(address: string, messageId: string, payload: string) {
    if (!isAndroidNative()) return { ack: false };
    if (VmnBluetoothPlugin.sendMessage) {
      return VmnBluetoothPlugin.sendMessage({ address, messageId, payload });
    }
    await VmnBluetoothPlugin.sendFrame({ address, channel: 'data', payload });
    return { ack: true };
  },
  async startVoiceExperiment(address: string) {
    if (!isAndroidNative()) {
      return {
        supported: false,
        reason: 'Bluetooth voice requires Android native Bluetooth Classic SCO/RFCOMM.',
      };
    }
    return VmnBluetoothPlugin.startVoiceExperiment({ address });
  },
};

export const wifiDirectBridge = {
  async checkAvailability() {
    if (!isAndroidNative()) {
      return {
        supported: false,
        enabled: false,
        reason: 'Wi-Fi Direct (Wi-Fi P2P) requires the AirDial Android app.',
      };
    }
    return VmnWifiDirectPlugin.checkAvailability();
  },
  async discoverPeers() {
    if (!isAndroidNative()) return { peers: [] as NearbyPeer[] };
    return VmnWifiDirectPlugin.discoverPeers();
  },
  async connectPeer(deviceAddress: string) {
    if (!isAndroidNative()) return { connected: false };
    return VmnWifiDirectPlugin.connectPeer({ deviceAddress });
  },
  async sendMessage(ip: string, messageId: string, payload: string) {
    if (!isAndroidNative()) return { ack: false };
    return VmnWifiDirectPlugin.sendMessage({ ip, messageId, payload });
  },
  async startLocalAudioCall(ip: string) {
    if (!isAndroidNative()) {
      return {
        supported: false,
        active: false,
        reason: 'Wi-Fi Direct audio requires Android native Wi-Fi P2P sockets.',
      };
    }
    return VmnWifiDirectPlugin.startLocalAudioCall({ ip });
  },
};

