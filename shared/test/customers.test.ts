import { describe, expect, it } from 'vitest';
import {
  customerCreate,
  customerQuery,
  customerChoice,
  customerSummary,
} from '../src/customers.js';

describe('customer directory boundary', () => {
  const named = {
    name: '  Example   Trading ',
    type: 'business',
    requestId: '6b520404-b0d9-40ce-94de-78faf686913b',
  };
  it('requires a name and type, with a normalized label and replay key', () => {
    expect(customerCreate.parse(named).name).toBe('Example Trading');
    expect(customerCreate.parse({ ...named, type: 'individual', name: 'Lúcia' }).name).toBe(
      'Lúcia',
    );
    for (const bad of [
      { name: '' },
      { name: '---' },
      { type: 'unknown' },
      { name: 'A\u0000B' },
      { name: 'X'.repeat(161) },
      { requestId: 'not-a-key' },
    ])
      expect(customerCreate.safeParse({ ...named, ...bad }).success).toBe(false);
  });
  it('rejects protected and out-of-scope fields', () => {
    for (const field of [
      'isActive',
      'customerNo',
      'createdBy',
      'creditLimit',
      'kraPin',
      'address',
      'balance',
      'version',
    ]) {
      expect(customerCreate.safeParse({ ...named, [field]: 'forbidden' }).success).toBe(false);
    }
  });
  it('bounds search and rejects invalid filter and cursor values', () => {
    expect(customerQuery.parse({})).toEqual({ q: '', status: 'active', limit: 20 });
    for (const query of [
      { limit: 0 },
      { limit: 51 },
      { cursor: 'bad' },
      { q: { $ne: null } },
      { status: 'x' },
      { type: 'other' },
    ])
      expect(customerQuery.safeParse(query).success).toBe(false);
  });
  it('rejects private fields on summary responses and inactive selections', () => {
    const row = {
      id: 'a'.repeat(24),
      customerNo: 'CUS-2026-00001',
      type: 'individual',
      name: 'Example',
      isActive: true,
      version: 1,
    };
    expect(customerChoice.parse({ data: row, meta: {} }).data).toEqual(row);
    expect(customerChoice.safeParse({ data: { ...row, isActive: false }, meta: {} }).success).toBe(
      false,
    );
    for (const key of ['email', 'phone', 'requestId', 'requestDigest', 'createdBy'])
      expect(customerSummary.safeParse({ ...row, [key]: 'hidden' }).success).toBe(false);
  });
});
