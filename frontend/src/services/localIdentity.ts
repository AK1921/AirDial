import { openDB } from 'idb';

const ID_DB_NAME = 'vmn_identity_db';
const ID_STORE = 'identity';

export interface LocalDeviceIdentity {
  fingerprint: string;
  publicKeyB64: string;
  privateKey: CryptoKey;
}

function toBase64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function toHex(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function computePublicKeyFingerprint(rawPubKey: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', rawPubKey);
  return toHex(hash).slice(0, 32);
}

export async function getOrCreateLocalIdentity(): Promise<LocalDeviceIdentity> {
  if (typeof indexedDB !== 'undefined') {
    try {
      const db = await openDB(ID_DB_NAME, 1, {
        upgrade(d) {
          if (!d.objectStoreNames.contains(ID_STORE)) {
            d.createObjectStore(ID_STORE);
          }
        },
      });
      const existing = (await db.get(ID_STORE, 'primary')) as LocalDeviceIdentity | undefined;
      if (existing?.privateKey && existing?.publicKeyB64 && existing?.fingerprint) {
        return existing;
      }
      const generated = await generateIdentity();
      await db.put(ID_STORE, generated, 'primary');
      return generated;
    } catch {
      // Fallback to in-memory identity in restricted environments
    }
  }
  return generateIdentity();
}

async function generateIdentity(): Promise<LocalDeviceIdentity> {
  const kp = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  );
  const rawPub = await crypto.subtle.exportKey('raw', kp.publicKey);
  const fingerprint = await computePublicKeyFingerprint(rawPub);
  return {
    fingerprint,
    publicKeyB64: toBase64(rawPub),
    privateKey: kp.privateKey,
  };
}

/**
 * Generates a rotating 15-minute ephemeral ID (12-char hex) derived from the
 * local fingerprint + 15-min time window so BLE advertisements never expose usernames/VMN IDs.
 */
export async function computeRotatingEphemeralId(
  fingerprint: string,
  nowMs = Date.now()
): Promise<string> {
  const windowIndex = Math.floor(nowMs / (15 * 60 * 1000));
  const data = new TextEncoder().encode(`vmn-ephemeral:${fingerprint}:${windowIndex}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return toHex(digest).slice(0, 12);
}

