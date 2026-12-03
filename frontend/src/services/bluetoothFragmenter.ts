/**
 * Reliable BLE/RFCOMM message fragmentation & reassembly with sequence numbers,
 * CRC32 checksums, duplicate suppression, and out-of-order reassembly.
 */

export interface FragmentPacket {
  msgId: string;
  seq: number;
  total: number;
  crc32: number;
  data: string;
}

export function crc32(str: string): number {
  let crc = 0xffffffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i);
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function fragmentPayload(
  msgId: string,
  payload: string,
  mtuPayloadBytes = 128
): FragmentPacket[] {
  const chunkSize = Math.max(16, mtuPayloadBytes);
  const chunks: string[] = [];
  for (let i = 0; i < payload.length; i += chunkSize) {
    chunks.push(payload.slice(i, i + chunkSize));
  }
  if (chunks.length === 0) chunks.push('');
  const total = chunks.length;
  const fullChecksum = crc32(payload);
  return chunks.map((data, seq) => ({
    msgId,
    seq,
    total,
    crc32: fullChecksum,
    data,
  }));
}

export class FragmentReassembler {
  private buckets = new Map<
    string,
    { total: number; crc32: number; parts: Map<number, string> }
  >();
  private completedIds = new Set<string>();

  push(pkt: FragmentPacket): { complete: boolean; payload?: string; error?: string } {
    if (pkt.seq < 0 || pkt.seq >= pkt.total || pkt.total <= 0) {
      return { complete: false, error: 'Invalid fragment sequence' };
    }
    if (this.completedIds.has(pkt.msgId)) {
      return { complete: false };
    }
    let bucket = this.buckets.get(pkt.msgId);
    if (!bucket) {
      bucket = { total: pkt.total, crc32: pkt.crc32, parts: new Map() };
      this.buckets.set(pkt.msgId, bucket);
    }
    // Duplicate chunk is idempotent
    if (!bucket.parts.has(pkt.seq)) {
      bucket.parts.set(pkt.seq, pkt.data);
    }
    if (bucket.parts.size < bucket.total) {
      return { complete: false };
    }

    const ordered: string[] = [];
    for (let i = 0; i < bucket.total; i++) {
      ordered.push(bucket.parts.get(i) ?? '');
    }
    this.buckets.delete(pkt.msgId);
    this.completedIds.add(pkt.msgId);
    if (this.completedIds.size > 500) {
      const first = this.completedIds.values().next().value;
      if (first) this.completedIds.delete(first);
    }
    const full = ordered.join('');
    if (crc32(full) !== bucket.crc32) {
      return { complete: false, error: 'Fragment reassembly CRC32 mismatch' };
    }
    return { complete: true, payload: full };
  }
}

export async function sendFragmentsWithAck(
  packets: FragmentPacket[],
  sendFn: (pkt: FragmentPacket) => Promise<boolean>,
  maxRetries = 3,
  baseBackoffMs = 40
): Promise<boolean> {
  for (const pkt of packets) {
    let acked = false;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        acked = await sendFn(pkt);
        if (acked) break;
      } catch {
        // Retry with exponential backoff
      }
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, baseBackoffMs * Math.pow(2, attempt)));
      }
    }
    if (!acked) return false;
  }
  return true;
}

