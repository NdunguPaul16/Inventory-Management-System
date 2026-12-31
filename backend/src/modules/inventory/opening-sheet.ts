import { createHash } from 'node:crypto';
import { Decimal } from 'decimal.js';
import type { ClientSession } from 'mongoose';
import {
  z,
  openingStockSchema,
  openingStockBatchSchema,
  pricingDay,
  reviewUnits,
  kesCents,
  extendPrice,
  checkedCents,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { StockAction } from './action-model.js';
import { StockMovement } from './engine/models.js';
import { Item } from './items/model.js';
import { Location } from './locations/model.js';
import type { OpeningCheck } from './visibility.js';

const id = z.string().regex(/^[a-f0-9]{24}$/);
const sheetSchema = z.strictObject({
  reference: z.string().regex(/^[A-Z0-9-]{1,80}$/),
  site: id,
  day: z.iso.date(),
  cutoff: z.iso.datetime(),
  lines: z
    .array(
      z.strictObject({
        itemId: id,
        sku: z.string().min(1),
        unit: z.string().min(1),
        conversions: z.array(z.strictObject({ unit: z.string(), baseQuantity: z.string() })),
        quantity: openingStockSchema.shape.quantity,
        kes: z.string().min(1),
        totalCents: z.number().int().positive().safe(),
      }),
    )
    .min(1)
    .max(100),
});

// This binds the independently attested mandate to the exact private sheet.
// A digest proves equality only. No HTTP body can supply the mandate or sheet.
export function openingDigest(input: unknown) {
  return createHash('sha256')
    .update(JSON.stringify(sheetSchema.parse(input)))
    .digest('hex');
}

function check(ok: unknown): asserts ok {
  if (!ok)
    throw AppError.conflict('Check the approved opening sheet, item eligibility and closing time.');
}

// Called under the authority fence, in the same transaction as the request,
// approval or ledger writes. Exclude only movements just made in this transaction.
export async function verifyOpening(
  session: ClientSession,
  action: OpeningCheck,
  sites: readonly string[],
  digest: string | undefined,
  evidence: unknown,
) {
  const parsed = sheetSchema.safeParse(evidence);
  if (!parsed.success || !digest || digest !== openingDigest(parsed.data))
    throw AppError.forbidden('A verified opening sheet is required.');
  const sheet = parsed.data;
  const result = (
    action.type === 'OPENING' ? openingStockSchema : openingStockBatchSchema
  ).safeParse(action.payload);
  check(result.success);
  const input = result.data;
  const lines = 'lines' in input ? input.lines : [input];
  const ids = sheet.lines.map((l) => l.itemId);
  const unique = new Set(ids);
  const close = Date.parse(sheet.cutoff);
  check(
    sites.includes(sheet.site) &&
      pricingDay(new Date()) === sheet.day &&
      Date.now() < close &&
      pricingDay(new Date(close - 1)) === sheet.day &&
      input.sourceDoc.number === sheet.reference &&
      ids.length === unique.size &&
      lines.length === ids.length,
  );
  const items = await Item.find({ _id: { $in: ids } })
    .session(session)
    .lean();
  const site = await Location.findOne({ _id: sheet.site, isActive: true, type: 'WAREHOUSE' })
    .session(session)
    .lean();
  check(site);
  for (const line of lines) {
    const item = items.find((i) => String(i._id) === line.itemId);
    const expected = sheet.lines.find((l) => l.itemId === line.itemId);
    check(
      expected &&
        unique.delete(line.itemId) &&
        line.locationId === sheet.site &&
        (!('locationCode' in line) || !line.locationCode || line.locationCode === site.code) &&
        !line.serialNumbers?.length &&
        (!line.receivedAt || line.receivedAt === sheet.day + 'T00:00:00.000Z') &&
        new Decimal(line.quantity).eq(expected.quantity),
    );
    check(
      item &&
        item.isActive &&
        item.type !== 'SERVICE' &&
        !item.trackBatch &&
        !item.trackSerial &&
        item.sku === expected.sku &&
        item.baseUnit === expected.unit &&
        item.unitConversions.length === expected.conversions.length &&
        item.unitConversions.every(
          (c, i) =>
            c.unit === expected.conversions[i]?.unit &&
            c.baseQuantity === expected.conversions[i]?.baseQuantity,
        ) &&
        reviewUnits(item).every((r) => r.warnings.length === 0) &&
        (!('sku' in line) || !line.sku || line.sku === item.sku),
    );
    let exact: boolean;
    try {
      const cents = kesCents(expected.kes);
      const value = extendPrice(expected.quantity, cents);
      exact =
        cents === line.unitCost &&
        !value.remainder &&
        checkedCents(value.whole) === expected.totalCents;
    } catch {
      // Invalid, inexact or out-of-range evidence cannot authorize an opening.
      exact = false;
    }
    check(exact);
  }
  const pair = { itemId: { $in: ids }, locationId: sheet.site };
  const prior = await StockAction.exists({
    ...(action.actionId ? { _id: { $ne: action.actionId } } : {}),
    actionType: { $in: ['OPENING', 'OPENING_BATCH'] },
    status: { $ne: 'REJECTED' },
    $or: [
      { 'payload.sourceDoc.number': sheet.reference },
      { 'payload.itemId': pair.itemId, 'payload.locationId': sheet.site },
      { 'payload.lines': { $elemMatch: pair } },
    ],
  }).session(session);
  if (
    prior ||
    (await StockMovement.exists({ ...pair, _id: { $nin: action.movementIds ?? [] } }).session(
      session,
    ))
  )
    throw AppError.conflict('Check existing opening requests and stock history before proceeding.');
  check(Date.now() < close);
}
