import { connectDatabase, disconnectDatabase } from '../config/db';
import { Contact } from '../models/Contact';

/**
 * Idempotent Phase 2 migration: backfills additive Contact fields (`source`, `isTemporary`)
 * on existing records. Safe to run multiple times.
 * Rollback: unset `source`, `isTemporary`, `peerPublicKey`, `peerKeyFingerprint`, `lastSeenNearbyAt`.
 */
export async function runPhase2Migration(): Promise<{ matched: number; modified: number }> {
  const res = await Contact.updateMany(
    { $or: [{ source: { $exists: false } }, { isTemporary: { $exists: false } }] },
    { $set: { source: 'internet', isTemporary: false } }
  );
  return { matched: res.matchedCount, modified: res.modifiedCount };
}

if (require.main === module) {
  (async () => {
    await connectDatabase();
    const out = await runPhase2Migration();
    console.log(`[Migrate Phase 2] matched=${out.matched}, modified=${out.modified}`);
    await disconnectDatabase();
  })();
}

