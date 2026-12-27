import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { issueCommand, issueSelection } from '../src/issues.js';

it('binds issue actions to one numbered draft revision, independent check and unique request', () => {
  const selection = { number: 'DN-2026-00001', version: 1 };
  const command = { ...selection, requestId: randomUUID(), checkId: randomUUID() };
  expect(issueSelection.parse(selection)).toEqual(selection);
  expect(issueCommand.parse(command)).toEqual(command);
  for (const patch of [
    { version: 0 },
    { warehouseId: randomUUID() },
    { status: 'Posted' },
    { costCents: 1 },
    { factor: '100' },
    { lines: [] },
    { checkId: 'old' },
    { requestId: '' },
  ]) {
    expect(issueCommand.safeParse({ ...command, ...patch }).success).toBe(false);
  }
});
