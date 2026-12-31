import { ApiRequestError } from '../../lib/api';

export type Signed<T> = { command: T; proof: { issuedAt: number; signature: string } };
export function pendingDecision(error: unknown) {
  if (!(error instanceof ApiRequestError) || error.status !== 403) return;
  const details = error.details;
  if (
    !details ||
    typeof details !== 'object' ||
    !('challenge' in details) ||
    typeof details.challenge !== 'string' ||
    details.challenge.length > 8192
  )
    return;
  try {
    const { purpose, issuedAt } = JSON.parse(details.challenge);
    if (purpose === 'inventory.decision.v1' && Number.isSafeInteger(issuedAt))
      return { message: details.challenge, issuedAt: issuedAt as number };
  } catch {
    return;
  }
}
