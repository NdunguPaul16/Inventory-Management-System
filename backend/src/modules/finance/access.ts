import { Types, type ClientSession } from 'mongoose';
import { settlementOptions, settlementRead, pricingDay } from '@ims/shared';
import { customerCollection } from '../customers/model.js';
import { digest } from '../customers/directory.js';
import { allow, invoiceAudience, principal, type ReviewContext } from '../sales/review-access.js';
import { clock, transaction } from '../sales/review-trial.js';
import { warehouseOptions } from '../sales/warehouses.js';

export async function access(ctx: ReviewContext, s: ClientSession) {
  const actor = await principal(ctx, 'reader', s);
  const has = (p: string) => actor.permissions.includes(p);
  allow(actor.sites !== 'all' && settlementRead.every(has));
  const ids = invoiceAudience(ctx, actor.id);
  const sites = await warehouseOptions(actor.sites, s);
  allow(sites.length && ids.length);
  const records = await customerCollection(ctx.trial.db)
    .find(
      { _id: { $in: ids.map((id) => new Types.ObjectId(id)) } },
      { session: s, projection: { _id: 1, customerNo: 1, name: 1, isActive: 1, version: 1 } },
    )
    .sort({ customerNo: 1 })
    .toArray();
  const options = settlementOptions.parse({
    sites,
    today: pricingDay(clock(ctx)),
    customers: records.map(({ _id, name, customerNo, isActive }) => ({
      id: String(_id),
      name,
      customerNo,
      isActive,
    })),
  });
  const witness = {
    id: actor.id,
    person: actor.person,
    stamp: actor.stamp,
    sessionId: String(ctx.auth.sessionId),
  };
  return { actor, witness, options, has, stamp: digest([witness, options, records]) };
}

export async function choices(ctx: ReviewContext) {
  return transaction(ctx, false, async (s) => {
    const result = await access(ctx, s);
    await transaction(ctx, false, async (fresh) =>
      allow((await access(ctx, fresh)).stamp === result.stamp),
    );
    return result.options;
  });
}
