import { it, expect } from 'vitest';
import {
  commercialDocument,
  documentWarning,
  type CommercialDocument,
} from '../src/invoice-document.js';
const sums = { netCents: 50, taxCents: 8, grossCents: 58 };
const line = {
  line: 1,
  sku: 'DEMO',
  description: 'Demo board',
  unit: 'M',
  baseUnit: 'M',
  factor: '1',
  quantity: '0.5',
  base: '0.5',
  unitCents: 100,
  treatment: { classification: 'standard', rateBps: 1600 } as const,
  ...sums,
};
const sample: CommercialDocument = {
  warning: documentWarning,
  reference: 'MOCK-DOC-00000001',
  source: 'SIM-' + 'A'.repeat(24),
  revision: 2,
  preparation: 'PREP-' + 'B'.repeat(24),
  generatedAt: '2026-04-10T10:02:00Z',
  suppliedAt: '2026-04-10T10:00:00Z',
  reviewedAt: '2026-04-10T10:01:00Z',
  approvedUntil: '2026-04-10T10:15:00Z',
  order: 'SO-2026-00001',
  warehouse: 'West',
  deliveries: ['DN-2026-00001'],
  seller: { name: 'Example seller', address: 'Example Road', marker: 'MOCK-SELLER-111' },
  buyer: { name: 'Example buyer', address: 'Example Street', marker: 'MOCK-BUYER-222' },
  customerNo: 'CUS-2026-00001',
  currency: 'KES',
  pricing: 'exclusive',
  discountCents: 0,
  taxVersion: 2,
  commercialVersion: 1,
  partyVersion: 1,
  independentReview: true,
  lines: [line],
  ...sums,
};
const valid = (changes: object) => commercialDocument.safeParse({ ...sample, ...changes }).success;
it('requires every commercial field, private labels and distinct synthetic identities', () => {
  expect(commercialDocument.parse(sample)).toEqual(sample);
  for (const key of Object.keys(sample)) expect(valid({ [key]: undefined })).toBe(false);
  for (const key of Object.keys(line))
    expect(valid({ lines: [{ ...line, [key]: undefined }] })).toBe(false);
  for (const changes of [
    { invoiceNumber: 1 },
    { warning: '' },
    { seller: sample.buyer },
    { buyer: { ...sample.buyer, address: ' ' } },
    { generatedAt: sample.approvedUntil },
    { deliveries: [...sample.deliveries, ...sample.deliveries] },
    { independentReview: false },
  ])
    expect(valid(changes)).toBe(false);
});
it('refuses fractional cents, mismatched units, repeated lines and inconsistent historical amounts', () => {
  for (const changes of [
    { unitCents: 101 },
    { quantity: '0' },
    { factor: '2' },
    { unit: 'BOX' },
    { taxCents: 9 },
    { grossCents: 57 },
    { netCents: 51 },
    { treatment: { classification: 'unassessed', rateBps: null } },
  ])
    expect(valid({ lines: [{ ...line, ...changes }] })).toBe(false);
  expect(valid({ taxCents: 9, grossCents: 59 })).toBe(false);
  expect(valid({ lines: [line, line], netCents: 100, taxCents: 16, grossCents: 116 })).toBe(false);
});
it('blocks a one-cent rate group conflict and keeps zero-rated and exempt treatments distinct', () => {
  const tiny = {
    ...line,
    quantity: '1',
    base: '1',
    unitCents: 3,
    netCents: 3,
    taxCents: 0,
    grossCents: 3,
  };
  const totals = { netCents: 6, taxCents: 0, grossCents: 6 };
  expect(valid({ ...totals, lines: [tiny, { ...tiny, line: 2 }] })).toBe(false);
  expect(
    valid({
      ...totals,
      lines: [
        { ...tiny, treatment: { classification: 'exempt', rateBps: null } },
        { ...tiny, line: 2, treatment: { classification: 'zero-rated', rateBps: 0 } },
      ],
    }),
  ).toBe(true);
});
