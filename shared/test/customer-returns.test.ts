import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { returnCommand } from '../src/customer-returns.js';
const draft = {
  number: 'DN-2026-12345',
  version: 1,
  action: 'request',
  binding: 'a'.repeat(64),
  destination: 'b'.repeat(24),
  reason: 'Unopened goods',
  requestId: randomUUID(),
  lines: [{ row: 1, quantity: '0.125' }],
};
it('accepts exact return quantities and rejects caller supplied handover, financial and identity evidence', () => {
  expect(returnCommand.parse(draft)).toEqual(draft);
  for (const extra of [
    { customer: 'Other' },
    { handover: true },
    { cost: 0 },
    { serial: 'X' },
    { actor: 'Other' },
    { decision: 'Approved' },
    { reason: ' ' },
  ])
    expect(returnCommand.safeParse({ ...draft, ...extra }).success).toBe(false);
});
it('rejects imprecise or signed custody quantities and requires versioned review', () => {
  for (const quantity of ['-1', '1e2', '9'.repeat(35), 1])
    expect(returnCommand.safeParse({ ...draft, lines: [{ row: 1, quantity }] }).success).toBe(
      false,
    );
  const review = {
    action: 'review',
    number: draft.number,
    version: 1,
    reference: 'RT-2026-12345',
    requestId: randomUUID(),
    decision: 'Approved',
    reason: 'Checked all seals',
  };
  expect(returnCommand.safeParse(review).success).toBe(false);
  expect(returnCommand.safeParse({ ...review, revision: 3 }).success).toBe(true);
});
