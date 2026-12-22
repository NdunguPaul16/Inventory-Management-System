import type { mongo } from 'mongoose';

export const legacyName = 'audit_log';
export const evidenceName = 'audit_migration_evidence';
export const retiredPrefix = 'audit_log_retired_';

export async function inspectHistory(db: mongo.Db) {
  const entries = await db.listCollections({}, { nameOnly: false }).toArray();
  const source = entries.find((entry) => entry.name === legacyName);
  for (const entry of entries) {
    const retired = entry.name.startsWith(retiredPrefix);
    if (!retired && ![legacyName, 'audit_logs', evidenceName].includes(entry.name)) continue;
    if (
      entry.type !== 'collection' ||
      entry.options?.capped ||
      entry.options?.timeseries ||
      (retired && (await db.collection(entry.name).findOne({}, { projection: { _id: 1 } })))
    ) {
      return { state: 'review' } as const;
    }
  }
  if (
    await db
      .collection(evidenceName)
      .findOne({ status: { $ne: 'archived' } }, { projection: { _id: 1 } })
  ) {
    return { state: 'pending' } as const;
  }
  return { state: 'clear', source } as const;
}

/** A restart must never move history or resolve an operator decision. */
export async function auditReady(db: mongo.Db, logger: { error: (message: string) => void }) {
  const history = await inspectHistory(db);
  if (history.state !== 'clear') {
    logger.error('AUDIT_CONFLICT: Historical audit evidence requires private operator review.');
    return false;
  }
  if (history.source && (await db.collection(legacyName).findOne({}, { projection: { _id: 1 } }))) {
    logger.error(
      'AUDIT_MIGRATION_REQUIRED: Review legacy audit history before an approved transfer.',
    );
    return false;
  }
  return true;
}
