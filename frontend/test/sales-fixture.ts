import type { SaleSnapshot } from '@ims/shared';
const date = '2026-12-23T09:00:00.000Z';
export const example: SaleSnapshot = {
  id: 'a'.repeat(24),
  version: 1,
  number: 'SD-2026-00001',
  status: 'Draft',
  currency: 'KES',
  priceSource: 'Manual',
  priceReason: null,
  createdAt: date,
  updatedAt: date,
  customer: {
    id: 'a'.repeat(24),
    customerNo: 'CUS-2026-00001',
    version: 1,
    name: 'Fictional Studio',
    type: 'business',
  },
  lines: [
    {
      itemId: 'b'.repeat(24),
      itemUpdatedAt: date,
      sku: 'TEST',
      name: 'Example',
      trackSerial: false,
      trackBatch: false,
      quantity: '2',
      baseQuantity: '20',
      factor: '10',
      unit: 'BOX',
      baseUnit: 'PCS',
      unitCents: 125,
      totalCents: 250,
    },
  ],
  totalCents: 250,
};
