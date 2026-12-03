/**
 * Canonical conversationId resolver supporting both:
 * - Online VMN IDs: `AIR-1111-2222::AIR-3333-4444`
 * - Accountless Nearby fingerprints: `nearby:<fpA>:<fpB>`
 */
export function resolveConversationId(idA: string, idB: string): string {
  const isNearby = idA.startsWith('nearby:') || idB.startsWith('nearby:');
  if (isNearby) {
    const cleanA = idA.replace(/^nearby:/, '');
    const cleanB = idB.replace(/^nearby:/, '');
    const [first, second] = [cleanA, cleanB].sort();
    return `nearby:${first}:${second}`;
  }
  return [idA, idB].sort().join('::');
}

