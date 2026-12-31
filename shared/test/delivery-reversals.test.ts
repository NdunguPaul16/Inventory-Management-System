import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { correctionAction } from '../src/delivery-reversals.js';
const request = {
  number: 'DN-2026-12345',
  version: 1,
  action: 'request',
  reason: 'Counted twice',
  beforeDispatch: true,
  lines: [{ line: 1, quantity: '1' }],
  requestId: randomUUID(),
  binding: 'a'.repeat(64),
};
it('requires a documented pre-dispatch mistake and rejects injected stock or financial evidence', () => {
  expect(correctionAction.parse(request)).toEqual(request);
  for (const change of [
    { reason: '   ' },
    { beforeDispatch: false },
    { serials: [] },
    { warehouseId: 'other' },
    { factor: '1' },
    { centValue: 1 },
    { lines: [{ line: 1, quantity: '-1' }] },
    { requestId: '' },
  ])
    expect(correctionAction.safeParse({ ...request, ...change }).success).toBe(false);
});
it('requires the exact reversal revision, explicit confirmation and independent decision reason', () => {
  const target = {
    number: request.number,
    version: 1,
    reference: 'DR-2026-00002',
    revision: 2,
    requestId: randomUUID(),
  };
  const post = { ...target, action: 'post', confirm: true };
  expect(correctionAction.parse(post)).toEqual(post);
  for (const input of [
    { ...post, revision: 0 },
    { ...post, confirm: false },
    { ...target, action: 'review', decision: 'Approved' },
  ])
    expect(correctionAction.safeParse(input).success).toBe(false);
});
