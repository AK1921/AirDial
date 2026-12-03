// Zero-trust Bluetooth session security: ECDH P-256 + HKDF-SHA256 + AES-256-GCM + SAS verification

export interface EphemeralKeyPair {
  privateKey: CryptoKey;
  publicKeyB64: string;
  nonce: string;
}

export interface BluetoothHandshakePayload {
  kind: 'vmn-bt-handshake';
  v: 1;
  vmnId: string;
  username: string;
  displayName: string;
  deviceType: string;
  publicKey: string;
  nonce: string;
  timestamp: number;
}

export interface EncryptedBluetoothFrame {
  kind: 'vmn-bt-msg' | 'vmn-bt-ack';
  messageId: string;
  iv: string;
  ct: string;
  ts: number;
}

const MAX_CLOCK_SKEW_MS = 120_000;

function toBase64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export async function generateEphemeralKeyPair(): Promise<EphemeralKeyPair> {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  );
  const rawPub = await crypto.subtle.exportKey('raw', pair.publicKey);
  const nonceBytes = crypto.getRandomValues(new Uint8Array(16));
  return {
    privateKey: pair.privateKey,
    publicKeyB64: toBase64(rawPub),
    nonce: toBase64(nonceBytes),
  };
}

export function buildHandshakePayload(opts: {
  vmnId: string;
  username: string;
  displayName: string;
  deviceType: string;
  keyPair: EphemeralKeyPair;
}): BluetoothHandshakePayload {
  return {
    kind: 'vmn-bt-handshake',
    v: 1,
    vmnId: opts.vmnId,
    username: opts.username,
    displayName: opts.displayName,
    deviceType: opts.deviceType,
    publicKey: opts.keyPair.publicKeyB64,
    nonce: opts.keyPair.nonce,
    timestamp: Date.now(),
  };
}

export async function verifyAndDeriveSession(opts: {
  localKeyPair: EphemeralKeyPair;
  remote: BluetoothHandshakePayload;
  seenNonces: Set<string>;
}): Promise<{ sessionKey: CryptoKey; sasCode: string }> {
  const { localKeyPair, remote, seenNonces } = opts;
  if (remote.kind !== 'vmn-bt-handshake' || remote.v !== 1) {
    throw new Error('Invalid VMN Bluetooth handshake format');
  }
  if (!remote.vmnId || !remote.username || !remote.publicKey || !remote.nonce) {
    throw new Error('Incomplete peer identity in Bluetooth handshake');
  }
  const skew = Math.abs(Date.now() - Number(remote.timestamp || 0));
  if (skew > MAX_CLOCK_SKEW_MS) {
    throw new Error('Bluetooth handshake timestamp expired (possible replay attack)');
  }
  if (seenNonces.has(remote.nonce)) {
    throw new Error('Duplicate Bluetooth handshake nonce detected (replay blocked)');
  }
  seenNonces.add(remote.nonce);
  if (seenNonces.size > 500) {
    const first = seenNonces.values().next().value;
    if (first) seenNonces.delete(first);
  }

  const remoteRaw = fromBase64(remote.publicKey);
  const remotePubKey = await crypto.subtle.importKey(
    'raw',
    remoteRaw.buffer as ArrayBuffer,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: remotePubKey },
    localKeyPair.privateKey,
    256
  );

  const hkdfBase = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  const sortedNonces = [localKeyPair.nonce, remote.nonce].sort().join('|');
  const saltBytes = new TextEncoder().encode(sortedNonces);
  const infoBytes = new TextEncoder().encode('vmn-bt-v1');

  const sessionKey = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: saltBytes, info: infoBytes },
    hkdfBase,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );

  const sortedPubs = [localKeyPair.publicKeyB64, remote.publicKey].sort().join('|');
  const sasInput = new TextEncoder().encode(`${sortedPubs}|${sortedNonces}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', sasInput));
  const num = ((digest[0] << 16) | (digest[1] << 8) | digest[2]) % 1_000_000;
  const sasCode = String(num).padStart(6, '0');

  return { sessionKey, sasCode };
}

export async function encryptBluetoothPayload(
  sessionKey: CryptoKey,
  plaintext: string
): Promise<{ iv: string; ct: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const ctBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, sessionKey, encoded);
  return { iv: toBase64(iv), ct: toBase64(ctBuf) };
}

export type HandshakeState =
  | 'idle'
  | 'discovered'
  | 'connecting'
  | 'keyExchange'
  | 'sasPending'
  | 'approved'
  | 'active'
  | 'failed';

export interface CommitFrame {
  kind: 'vmn-bt-commit';
  v: 2;
  commitHash: string;
  fingerprint: string;
}

export interface RevealFrame {
  kind: 'vmn-bt-reveal';
  v: 2;
  publicKey: string;
  nonce: string;
  fingerprint: string;
}

export interface DirectionalSessionKeys {
  txKey: CryptoKey;
  rxKey: CryptoKey;
  sasCode: string;
  txCounter: number;
  lastRxCounter: number;
}

const VALID_TRANSITIONS: Record<HandshakeState, HandshakeState[]> = {
  idle: ['discovered', 'connecting', 'failed'],
  discovered: ['connecting', 'failed'],
  connecting: ['keyExchange', 'failed'],
  keyExchange: ['sasPending', 'failed'],
  sasPending: ['approved', 'failed'],
  approved: ['active', 'failed'],
  active: ['idle', 'failed'],
  failed: ['idle', 'discovered', 'connecting'],
};

export function transitionHandshakeState(
  current: HandshakeState,
  next: HandshakeState
): HandshakeState {
  if (!VALID_TRANSITIONS[current].includes(next)) {
    throw new Error(`Invalid handshake state transition: ${current} -> ${next}`);
  }
  return next;
}

export async function computeCommitHash(publicKeyB64: string, nonce: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${publicKeyB64}|${nonce}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return toBase64(digest);
}

export async function verifyCommitReveal(
  commit: CommitFrame,
  reveal: RevealFrame
): Promise<boolean> {
  if (commit.kind !== 'vmn-bt-commit' || reveal.kind !== 'vmn-bt-reveal') return false;
  const expected = await computeCommitHash(reveal.publicKey, reveal.nonce);
  return expected === commit.commitHash;
}

export async function deriveDirectionalSession(opts: {
  role: 'initiator' | 'responder';
  localKeyPair: EphemeralKeyPair;
  localFingerprint: string;
  remotePublicKeyB64: string;
  remoteNonce: string;
  remoteFingerprint: string;
}): Promise<DirectionalSessionKeys> {
  const {
    role,
    localKeyPair,
    localFingerprint,
    remotePublicKeyB64,
    remoteNonce,
    remoteFingerprint,
  } = opts;

  const remoteRaw = fromBase64(remotePublicKeyB64);
  const remotePubKey = await crypto.subtle.importKey(
    'raw',
    remoteRaw.buffer as ArrayBuffer,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: remotePubKey },
    localKeyPair.privateKey,
    256
  );

  const hkdfBase = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  const sortedNonces = [localKeyPair.nonce, remoteNonce].sort().join('|');
  const sortedFps = [localFingerprint, remoteFingerprint].sort().join('|');
  const saltBytes = new TextEncoder().encode(`${sortedNonces}|${sortedFps}`);

  const i2rKey = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: saltBytes, info: new TextEncoder().encode('vmn-bt-v2-i2r') },
    hkdfBase,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );

  const r2iKey = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: saltBytes, info: new TextEncoder().encode('vmn-bt-v2-r2i') },
    hkdfBase,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );

  const sortedPubs = [localKeyPair.publicKeyB64, remotePublicKeyB64].sort().join('|');
  const transcript = new TextEncoder().encode(`${sortedPubs}|${sortedNonces}|${sortedFps}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', transcript));
  const num = ((digest[0] << 16) | (digest[1] << 8) | digest[2]) % 1_000_000;
  const sasCode = String(num).padStart(6, '0');

  return {
    txKey: role === 'initiator' ? i2rKey : r2iKey,
    rxKey: role === 'initiator' ? r2iKey : i2rKey,
    sasCode,
    txCounter: 0,
    lastRxCounter: 0,
  };
}

export async function encryptWithCounter(
  session: DirectionalSessionKeys,
  plaintext: string
): Promise<{ counter: number; iv: string; ct: string }> {
  session.txCounter += 1;
  const counter = session.txCounter;
  const iv = new Uint8Array(12);
  new DataView(iv.buffer).setUint32(8, counter, false);
  const aad = new TextEncoder().encode(`cnt:${counter}`);
  const ctBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad },
    session.txKey,
    new TextEncoder().encode(plaintext)
  );
  return { counter, iv: toBase64(iv), ct: toBase64(ctBuf) };
}

export async function decryptWithCounter(
  session: DirectionalSessionKeys,
  counter: number,
  ivB64: string,
  ctB64: string
): Promise<string> {
  if (!Number.isInteger(counter) || counter <= session.lastRxCounter) {
    throw new Error(`Replay or out-of-order frame counter rejected (${counter} <= ${session.lastRxCounter})`);
  }
  const iv = fromBase64(ivB64);
  const ct = fromBase64(ctB64);
  const aad = new TextEncoder().encode(`cnt:${counter}`);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer, additionalData: aad },
    session.rxKey,
    ct.buffer as ArrayBuffer
  );
  session.lastRxCounter = counter;
  return new TextDecoder().decode(plainBuf);
}

export async function decryptBluetoothPayload(
  sessionKey: CryptoKey,
  ivB64: string,
  ctB64: string
): Promise<string> {
  const iv = fromBase64(ivB64);
  const ct = fromBase64(ctB64);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    sessionKey,
    ct.buffer as ArrayBuffer
  );
  return new TextDecoder().decode(plainBuf);
}

