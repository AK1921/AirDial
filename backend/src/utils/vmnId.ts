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
 * Produces a canonical 1:1 conversation ID from two VMN IDs.
 */
export function getConversationId(vmnA: string, vmnB: string): string {
  return [vmnA, vmnB].sort().join('::');
}

