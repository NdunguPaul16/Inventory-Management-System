import { shiftResult, type ShiftCommand } from '@ims/shared';
import { digest } from '../customers/directory.js';
import { writeAuditLog } from '../audit/service.js';
import { allow, type ReviewContext } from '../sales/review-access.js';
import { transaction } from '../sales/review-trial.js';
import { verify } from './commercial.js';
import { owns } from './journal.js';
import { table, kind, entity, proof, reference, type ShiftEvent } from './shift-history.js';
import { report, compare } from './shift-report.js';

function result({ cmd, at, number }: ShiftEvent) {
  return shiftResult.parse({ action: cmd.action, requestId: cmd.requestId, at, number });
}
export async function shifts(ctx: ReviewContext, cmd: ShiftCommand) {
  const changing = 'requestId' in cmd && cmd.action !== 'recover';
  return transaction(ctx, changing, async (s) => {
    const day = 'day' in cmd ? cmd.day : undefined;
    const { who, a, desk, events, shifts, evidence, snapshots, now } = await report(ctx, s, day);
    const fresh = async (event?: ShiftEvent) => {
      await transaction(ctx, false, async (other) => {
        const next = await report(ctx, other, day);
        allow(next.who.stamp === who.stamp && digest(next.a) === digest(a));
        verify(next.desk.binding === desk.binding);
        if (event) verify(digest(proof(ctx, event.cmd, a, event.number)) === digest(event.voucher));
      });
    };
    if (!('requestId' in cmd)) {
      if (cmd.action !== 'desk') {
        allow(desk[cmd.action]);
        verify(cmd.binding === desk.binding);
        await writeAuditLog({
          actorId: who.actor.id,
          entityType: entity,
          entityId: digest([a.site, a.till, day]),
          action: kind + '.' + cmd.action,
          metadata: { binding: desk.binding },
          session: s,
        });
      }
      await fresh();
      return { status: 200, body: desk };
    }
    const id = 'shift:' + cmd.requestId;
    const prior = events.find((e) => e._id === id);
    if (cmd.action === 'recover' || prior) {
      allow(
        desk.canRecover &&
          prior &&
          owns(prior.actor, who.witness) &&
          digest(a) === digest(prior.assignment),
      );
      if (cmd.action !== 'recover') verify(digest(cmd) === digest(prior.cmd));
      await fresh();
      return { status: 200, body: result(prior) };
    }
    verify(desk.binding === cmd.binding);
    const number = cmd.action === 'open' ? reference(shifts.size + 1) : cmd.number;
    const target = desk.rows.find((r) => r.number === number);
    allow(
      cmd.action === 'open'
        ? desk.canOpen
        : cmd.action === 'count'
          ? target?.canCount
          : target?.canReview,
    );
    const voucher = proof(ctx, cmd, a, number);
    if ('evidence' in cmd) verify(!evidence.has(cmd.evidence));
    let frozen: ShiftEvent['frozen'] = null;
    if (cmd.action !== 'open') {
      const row = target;
      const data = snapshots.get(number);
      allow(row && data);
      if (cmd.action === 'count') {
        verify(!row.counts.length || cmd.reason);
        frozen = data.frozen;
      } else {
        verify(voucher?.kind === 'match');
        const check = compare(data.methods, cmd.cash, voucher, row.counts.at(-1)!.cash);
        verify(!check.flag || cmd.reason);
      }
    }
    const event: ShiftEvent = {
      _id: id,
      kind,
      number,
      actor: who.witness,
      operator: who.actor.name,
      assignment: a,
      at: now.toISOString(),
      sequence: events.length + 1,
      previous: digest(events.at(-1) ?? null),
      cmd,
      voucher,
      frozen,
    };
    await table(ctx).insertOne(event, { session: s });
    await writeAuditLog({
      actorId: who.actor.id,
      entityType: entity,
      entityId: number,
      action: kind + '.' + cmd.action,
      after: { sequence: event.sequence, proof: digest(event) },
      session: s,
    });
    await report(ctx, s, day);
    await fresh(event);
    return { status: 201, body: result(event) };
  });
}
