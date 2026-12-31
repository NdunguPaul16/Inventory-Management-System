import type { ClientSession } from 'mongoose';
import {
  z,
  shiftRights as g,
  settlementRead,
  pricingDay,
  reportRange,
  type ShiftCommand,
} from '@ims/shared';
import { AuditLog } from '../audit/model.js';
import { digest } from '../customers/directory.js';
import { allow, authority, type ReviewContext } from '../sales/review-access.js';
import { clock, eventStore } from '../sales/review-trial.js';
import type { Witness } from '../sales/invoice-simulation.js';
import { verify } from './commercial.js';
import { owns, independent, type Entry } from './journal.js';

const person = z.uuidv4().toLowerCase();
const location = {
  site: z.string().regex(/^[a-f0-9]{24}$/),
  till: z.string().regex(/^[A-Z0-9][A-Z0-9/-]{2,39}$/),
};
const duty = z.strictObject({
  ...location,
  duty: z.enum(['cashier', 'reviewer']),
  person,
  version: z.number().int().positive(),
});
export type Assignment = z.infer<typeof duty>;
export function assignment(ctx: ReviewContext, w: Witness) {
  const a = duty.safeParse(ctx.trial.tills?.assignment(w.id));
  allow(a.success && a.data.person === w.person);
  return a.data;
}
const cents = z.number().int().nonnegative();
const voucher = z.discriminatedUnion('kind', [
  z.strictObject({
    ...location,
    kind: z.literal('float'),
    day: z.iso.date(),
    cashier: person,
    verifiedBy: person,
    cents,
  }),
  z.strictObject({
    ...location,
    kind: z.literal('match'),
    number: z.string(),
    verifiedBy: person,
    mpesa: cents,
    bank: cents,
  }),
]);
type Command = Extract<ShiftCommand, { binding: string; requestId: string }>;
export const entity = 'cashier_shift';
export const kind = 'cashier-shift';
export type ShiftEvent = {
  _id: string;
  kind: typeof kind;
  number: string;
  sequence: number;
  previous: string;
  actor: Witness;
  operator: string;
  assignment: Assignment;
  at: string;
  cmd: Command;
  voucher: z.infer<typeof voucher> | null;
  frozen: { proof: string; reversed: string[] } | null;
};
export function proof(ctx: ReviewContext, cmd: Command, a: Assignment, number: string) {
  if (cmd.action === 'count') return null;
  const v = voucher.safeParse(ctx.trial.tills?.evidence(cmd.evidence));
  verify(v.success && v.data.site === a.site && v.data.till === a.till);
  const data = v.data;
  if (cmd.action === 'open')
    verify(
      data.kind === 'float' &&
        data.day === cmd.day &&
        data.cents === cmd.float &&
        data.cashier === a.person &&
        data.verifiedBy !== a.person,
    );
  else verify(data.kind === 'match' && data.number === number && data.verifiedBy === a.person);
  return data;
}
export const table = (ctx: ReviewContext) => ctx.trial.db.collection<ShiftEvent>(eventStore);
type Event<A extends Command['action']> = ShiftEvent & { cmd: Extract<Command, { action: A }> };
export type Shift = { start: Event<'open'>; counts: Event<'count'>[]; close?: Event<'review'> };
export function deadline(start: Event<'open'>) {
  return Math.min(+reportRange(undefined, start.cmd.day).$lt!, Date.parse(start.at) + 12 * 3600000);
}
export const reference = (n: number) => 'SIM-SH-' + String(n).padStart(8, '0');
export async function shiftHistory(ctx: ReviewContext, s: ClientSession) {
  const events = await table(ctx).find({ kind }, { session: s }).sort({ sequence: 1 }).toArray();
  const audit = await AuditLog.find({
    entityType: entity,
    action: { $in: ['open', 'count', 'review'].map((x) => kind + '.' + x) },
  })
    .session(s)
    .lean();
  verify(events.length === audit.length);
  const shifts = new Map<string, Shift>();
  const evidence = new Set<string>();
  for (const [i, e] of events.entries()) {
    const { cmd, number, actor, assignment: a } = e;
    const prev = events[i - 1];
    verify(
      e.sequence === i + 1 &&
        e.previous === digest(prev ?? null) &&
        e._id === 'shift:' + cmd.requestId &&
        (!prev || prev.at <= e.at) &&
        Date.parse(e.at) <= +clock(ctx) &&
        actor.person === a.person &&
        audit.some(
          (x) =>
            x.action === kind + '.' + cmd.action &&
            x.entityId === number &&
            String(x.actorId) === actor.id &&
            x.after?.sequence === e.sequence &&
            x.after.proof === digest(e),
        ),
    );
    if ('evidence' in cmd) {
      verify(!evidence.has(cmd.evidence));
      evidence.add(cmd.evidence);
    }
    if (cmd.action === 'open') {
      verify(
        a.duty === 'cashier' &&
          number === reference(shifts.size + 1) &&
          cmd.day === pricingDay(new Date(e.at)),
      );
      shifts.set(number, { start: e as Event<'open'>, counts: [] });
    } else {
      const item = shifts.get(number);
      verify(
        item &&
          !item.close &&
          number === cmd.number &&
          cmd.day === item.start.cmd.day &&
          a.site === item.start.assignment.site &&
          a.till === item.start.assignment.till,
      );
      if (cmd.action === 'count') {
        verify(
          owns(actor, item.start.actor) &&
            a.duty === 'cashier' &&
            e.frozen &&
            (!item.counts.length || digest(item.counts[0]!.frozen) === digest(e.frozen)),
        );
        item.counts.push(e as Event<'count'>);
      } else {
        verify(
          item.counts.length &&
            a.duty === 'reviewer' &&
            independent(actor, item.start.actor) &&
            e.voucher?.kind === 'match',
        );
        item.close = e as Event<'review'>;
      }
    }
  }
  return { events, shifts, evidence };
}

// The receipt belongs to its preparer, never the independent posting operator.
export async function receiptShift(
  ctx: ReviewContext,
  s: ClientSession,
  site: string,
  w: Witness,
  maker?: Entry,
) {
  if (!ctx.trial.tills) {
    verify(!maker?.shift && !(await table(ctx).findOne({ kind }, { session: s })));
    return;
  }
  const a = assignment(ctx, w);
  const person = await authority(ctx, w.id, 'reader', s);
  allow(
    a.site === site &&
      a.duty === 'cashier' &&
      person.person === w.person &&
      person.stamp === w.stamp &&
      person.sites !== 'all' &&
      person.sites.includes(site) &&
      [g.read, g.open, ...settlementRead].every((p) => person.permissions.includes(p)),
  );
  const active = Array.from((await shiftHistory(ctx, s)).shifts.values()).find(
    (x) => !x.close && owns(x.start.actor, w),
  );
  verify(
    active &&
      !active.counts.length &&
      +clock(ctx) < deadline(active.start) &&
      digest(a) === digest(active.start.assignment) &&
      active.start.actor.stamp === w.stamp &&
      (!maker || maker.shift === active.start.number),
  );
  return active.start.number;
}
