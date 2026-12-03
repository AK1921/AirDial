import crypto from 'crypto';

/**
 * Generates a human-friendly unique AirDial ID in the format AIR-XXXX-XXXX.
 */
export function generateVmnId(): string {
  const part1 = crypto.randomInt(1000, 9999);
  const part2 = crypto.randomInt(1000, 9999);
  return `AIR-${part1}-${part2}`;
}

/**
 * Produces a canonical 1:1 conversation ID from two VMN IDs, or two nearby fingerprints.
 * Preserves existing `A::B` format for VMN IDs and adds `nearby:fpA:fpB` for accountless nearby peers.
 */
export function getConversationId(idA: string, idB: string): string {
  const isNearby = idA.startsWith('nearby:') || idB.startsWith('nearby:');
  if (isNearby) {
    const cleanA = idA.replace(/^nearby:/, '');
    const cleanB = idB.replace(/^nearby:/, '');
    const [first, second] = [cleanA, cleanB].sort();
    return `nearby:${first}:${second}`;
  }
  return [idA, idB].sort().join('::');
}

