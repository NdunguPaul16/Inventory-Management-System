import { Types, type mongo } from 'mongoose';
import { unitReviewItemSchema, type UnitReviewItem } from '@ims/shared';

const pageSize = 25;

export async function readUnitPage(db: mongo.Db, before?: string) {
  // An explicit projection keeps category assignments, values and notes out of this report.
  const rows = await db
    .collection('items')
    .find(before ? { _id: { $lt: new Types.ObjectId(before) } } : {}, {
      projection: {
        sku: 1,
        baseUnit: 1,
        isActive: 1,
        trackSerial: 1,
        'unitConversions.unit': 1,
        'unitConversions.baseQuantity': 1,
      },
    })
    .sort({ _id: -1 })
    .limit(pageSize + 1)
    .toArray();
  const page = rows.slice(0, pageSize);
  const items: UnitReviewItem[] = page.map((row) => unitReviewItemSchema.parse(row));
  return { items, next: rows.length > pageSize ? String(page.at(-1)!._id) : null };
}
