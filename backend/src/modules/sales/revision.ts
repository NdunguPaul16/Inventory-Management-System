import { type ClientSession, Types } from 'mongoose';
import { type SaleSnapshot } from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { writeAuditLog } from '../audit/service.js';
import { draftCollection, type DraftRevision, snapshot } from './model.js';

export async function appendRevision(
  record: SaleSnapshot,
  submission: Pick<DraftRevision, 'actor' | 'creator' | 'requestId' | 'requestDigest'>,
  session: ClientSession,
) {
  const stored = { ...record, ...submission, _id: new Types.ObjectId() };
  const result = snapshot(stored);
  await draftCollection().insertOne(stored, { session });
  await writeAuditLog({
    actorId: submission.actor,
    entityType: 'sale_draft',
    entityId: record.id,
    action: record.version === 1 ? 'sale_draft.create' : 'sale_draft.edit',
    ...(record.version > 1 ? { before: { version: record.version - 1 } } : {}),
    after: { version: record.version },
    session,
  });
  return result;
}
export function replay(row: DraftRevision, digest: string) {
  if (row.requestDigest !== digest)
    throw AppError.conflict('This submission was already used. Review the saved draft.');
  return snapshot(row);
}
