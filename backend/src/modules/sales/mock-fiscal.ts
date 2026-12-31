import { commercialDocument, z, type CommercialDocument, type DocumentStatus } from '@ims/shared';
import { digest } from '../customers/directory.js';

// A local fixture contract only. No network, real identifiers or vendor protocol.
export function mockPayload(input: CommercialDocument) {
  const document = commercialDocument.parse(input);
  const body = { format: 'fictional-v1', document };
  return { identity: 'MOCK-' + digest(body), body };
}
export type MockPayload = ReturnType<typeof mockPayload>;
export type MockCheck = { payload: MockPayload; mode: 'check' | 'reconcile' };
type Outcome = Pick<DocumentStatus['history'][number], 'state' | 'receipt'>;
const cents = z.number().int().nonnegative();
const reply = z.strictObject({
  result: z.enum(['accepted', 'rejected', 'not-sent', 'cancelled']),
  identity: z.string(),
  reference: z.string(),
  currency: z.literal('KES'),
  netCents: cents,
  taxCents: cents,
  grossCents: cents,
  receipt: z
    .string()
    .regex(/^MOCK-ACK-[A-Z0-9]{1,32}$/)
    .nullable(),
});
export function localMatch(payload: MockPayload) {
  const { reference, netCents, taxCents, grossCents, currency } = payload.body.document;
  return {
    result: 'accepted',
    identity: payload.identity,
    reference,
    currency,
    netCents,
    taxCents,
    grossCents,
    receipt: 'MOCK-ACK-' + reference.slice(-8),
  };
}
export function reconcileMock(check: MockCheck, fixture?: (input: MockCheck) => unknown): Outcome {
  const { payload, mode } = check;
  const uncertain = { state: 'uncertain', receipt: null } as const;
  const conflict = { state: 'conflict', receipt: null } as const;
  let raw: unknown;
  try {
    raw = fixture ? fixture(structuredClone(check)) : localMatch(payload);
  } catch {
    return uncertain;
  }
  if (raw == null) return uncertain;
  const result = reply.safeParse(raw).data;
  const expected = localMatch(payload);
  if (
    !result ||
    result.identity !== expected.identity ||
    result.reference !== expected.reference ||
    result.netCents !== expected.netCents ||
    result.taxCents !== expected.taxCents ||
    result.grossCents !== expected.grossCents
  )
    return conflict;
  if (result.result === 'accepted')
    return result.receipt ? { state: 'matched', receipt: result.receipt } : conflict;
  if (result.receipt) return conflict;
  if (result.result === 'not-sent')
    return mode === 'reconcile' ? { state: 'retryable', receipt: null } : conflict;
  return { state: result.result, receipt: null };
}
