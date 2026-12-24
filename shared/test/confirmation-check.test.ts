import { expect, it } from 'vitest';
import { confirmationCheck } from '../src/commercial-review.js';

it('accepts a scoped, blocked outcome only, never a grant, amount or cost detail', () => {
  const data = {
    reviewId: 'a'.repeat(24),
    draftId: 'b'.repeat(24),
    warehouseId: 'c'.repeat(24),
    version: 1,
    checkedAt: '2026-12-24T10:11:12.000Z',
    status: 'Approved',
    tax: 'unassessed',
    confirmation: 'blocked',
  };
  expect(confirmationCheck.parse({ data })).toEqual({ data });
  for (const extra of [
    { tax: 0 },
    { confirmation: 'confirmed' },
    { status: 'Confirmed' },
    { costCents: 20 },
    { binding: 'private' },
    { version: 0 },
  ]) {
    expect(confirmationCheck.safeParse({ data: { ...data, ...extra } }).success).toBe(false);
  }
});
