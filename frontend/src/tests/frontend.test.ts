import { describe, expect, it } from 'vitest';
import { getOrCreateDeviceId, setTokens, getTokens, clearTokens } from '../services/api';
import { LocalCallRecorder } from '../services/recorder';
import { bluetoothBridge, wifiDirectBridge } from '../services/capacitorBridge';
import {
  buildHandshakePayload,
  decryptBluetoothPayload,
  encryptBluetoothPayload,
  generateEphemeralKeyPair,
  verifyAndDeriveSession,
} from '../services/bluetoothCrypto';
import { VmnBluetoothManager } from '../services/bluetoothService';

describe('VMN Frontend Core Services', () => {
  it('generates and persists a device ID and manages auth tokens', () => {
    const id1 = getOrCreateDeviceId();
    const id2 = getOrCreateDeviceId();
    expect(id1).toBe(id2);
    expect(id1.startsWith('web-')).toBe(true);

    setTokens('acc-123', 'ref-456');
    expect(getTokens()).toEqual({ accessToken: 'acc-123', refreshToken: 'ref-456' });
    clearTokens();
    expect(getTokens()).toEqual({ accessToken: null, refreshToken: null });
  });

  it('honestly reports native Bluetooth and Wi-Fi Direct as unsupported in web browser', async () => {
    const bt = await bluetoothBridge.checkAvailability();
    const wf = await wifiDirectBridge.checkAvailability();
    expect(bt.supported).toBe(false);
    expect(wf.supported).toBe(false);
  });

  it('instantiates LocalCallRecorder without throwing', () => {
    const rec = new LocalCallRecorder();
    expect(typeof rec.isSupported()).toBe('boolean');
  });
});

describe('VMN Bluetooth Security & Manager', () => {
  it('derives identical AES-256-GCM session keys and 6-digit SAS codes for two peers', async () => {
    const aliceKeys = await generateEphemeralKeyPair();
    const bobKeys = await generateEphemeralKeyPair();

    const aliceHs = buildHandshakePayload({
      vmnId: 'VMN-ALICE',
      username: 'user1',
      displayName: 'User One',
      deviceType: 'Android',
      keyPair: aliceKeys,
    });
    const bobHs = buildHandshakePayload({
      vmnId: 'VMN-BOB',
      username: 'user2',
      displayName: 'User Two',
      deviceType: 'Laptop / Web',
      keyPair: bobKeys,
    });

    const aliceSession = await verifyAndDeriveSession({
      localKeyPair: aliceKeys,
      remote: bobHs,
      seenNonces: new Set(),
    });
    const bobSession = await verifyAndDeriveSession({
      localKeyPair: bobKeys,
      remote: aliceHs,
      seenNonces: new Set(),
    });

    expect(aliceSession.sasCode).toMatch(/^\d{6}$/);
    expect(aliceSession.sasCode).toBe(bobSession.sasCode);

    const enc = await encryptBluetoothPayload(aliceSession.sessionKey, 'Hello over BLE!');
    const dec = await decryptBluetoothPayload(bobSession.sessionKey, enc.iv, enc.ct);
    expect(dec).toBe('Hello over BLE!');
  });

  it('blocks replayed handshakes and expired timestamps', async () => {
    const aliceKeys = await generateEphemeralKeyPair();
    const bobKeys = await generateEphemeralKeyPair();
    const seen = new Set<string>();

    const bobHs = buildHandshakePayload({
      vmnId: 'VMN-BOB',
      username: 'user2',
      displayName: 'User Two',
      deviceType: 'Android',
      keyPair: bobKeys,
    });

    await verifyAndDeriveSession({ localKeyPair: aliceKeys, remote: bobHs, seenNonces: seen });
    await expect(
      verifyAndDeriveSession({ localKeyPair: aliceKeys, remote: bobHs, seenNonces: seen })
    ).rejects.toThrow(/replay/i);

    const staleHs = { ...bobHs, nonce: 'fresh-nonce', timestamp: Date.now() - 300_000 };
    await expect(
      verifyAndDeriveSession({ localKeyPair: aliceKeys, remote: staleHs, seenNonces: seen })
    ).rejects.toThrow(/expired/i);
  });

  it('honestly reports unsupported capabilities and rejects discovery when Web Bluetooth is absent', async () => {
    const mgr = new VmnBluetoothManager();
    const caps = await mgr.getCapabilities();
    expect(caps.supported).toBe(false);
    expect(caps.canAdvertise).toBe(false);
    await expect(mgr.discoverNearbyDevices()).rejects.toThrow(/not supported/i);
  });
});

