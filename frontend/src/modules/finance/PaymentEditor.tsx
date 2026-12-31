import { useState } from 'react';
import {
  kesCents,
  receiptPlan,
  paymentMethods,
  settlementRights as g,
  totalCents,
  type CustomerStatement,
  type ReceiptPlan,
} from '@ims/shared';
import { field, primary } from '../sales/display';
import { kes } from '../reports/metrics';

export function PaymentEditor({
  data,
  has,
  save,
}: {
  data: CustomerStatement;
  has: (p: string) => boolean;
  save: (plan: ReceiptPlan) => void;
}) {
  const [kind, choose] = useState('');
  const [source, select] = useState('');
  const [amount, enter] = useState('');
  const [values, split] = useState<Record<string, string>>({});
  const [error, fail] = useState('');
  const invoices = data.rows.filter((r) => r.type === 'Invoice' && r.remaining > 0);
  const payments = data.rows.filter((r) => r.type === 'Receipt' && !r.reversed);
  const corrected = new Set(
    data.history.flatMap((h) =>
      h.action === 'post' && h.plan.kind === 'receipt' && h.plan.corrects ? [h.plan.corrects] : [],
    ),
  );
  const replace = data.rows.filter((r) => r.reversed && !corrected.has(r.number));
  const available = data.rows.filter(
    (r) =>
      r.type !== 'Invoice' &&
      r.remaining > 0 &&
      (!r.invoice || invoices.some((i) => i.number === r.invoice)),
  );
  const candidates = kind === 'reverse' ? payments : available;
  const from = candidates.find((r) => r.number === source);
  const eligible = invoices.filter(
    (r) => kind === 'receipt' || (from && (!from.invoice || r.number === from.invoice)),
  );
  if (!data.customer.isActive) return <p>Inactive customer. History only.</p>;
  function clear() {
    split({});
    select('');
    enter('');
    fail('');
  }
  function calculate() {
    try {
      const funds = kind === 'receipt' ? kesCents(amount) : (from?.remaining ?? 0);
      const splits = eligible
        .filter((x) => values[x.number])
        .map((x) => ({ invoice: x.number, cents: kesCents(values[x.number]!) }));
      const applied = totalCents(splits.map((x) => x.cents));
      if (
        !funds ||
        splits.some(
          (l) => !l.cents || l.cents > eligible.find((r) => r.number === l.invoice)!.remaining,
        ) ||
        applied > funds
      )
        return;
      return { funds, splits, applied };
    } catch {
      return;
    }
  }
  const preview = calculate();
  const choices = [
    ...(has(g.prepare) ? [['receipt', 'Record payment'] as const] : []),
    ...(has(g.allocate) && available.length && invoices.length
      ? [['allocate', 'Allocate available funds'] as const]
      : []),
    ...(has(g.reverse) && payments.length ? [['reverse', 'Reverse receipt'] as const] : []),
  ];
  if (!choices.length) return null;
  return (
    <div className="space-y-3 border-t border-slate-200 pt-4">
      <div className="flex flex-wrap gap-2">
        {choices.map(([id, label]) => (
          <button
            className={
              kind === id
                ? primary
                : 'min-h-11 rounded-lg border border-blue-700 px-3 font-medium text-blue-800'
            }
            key={id}
            aria-pressed={kind === id}
            onClick={() => {
              clear();
              choose(kind === id ? '' : id);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {kind && (
        <form
          key={kind}
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const raw = Object.fromEntries(new FormData(e.currentTarget));
            const parsed = receiptPlan.safeParse(
              kind === 'reverse'
                ? { kind, source, reason: raw.reason }
                : kind === 'allocate'
                  ? { kind, source, splits: preview?.splits }
                  : {
                      kind,
                      method: raw.method,
                      amountCents: preview?.funds,
                      evidence: raw.evidence,
                      reference: raw.reference,
                      paymentDay: raw.day,
                      splits: preview?.splits,
                      ...(raw.corrects && { corrects: raw.corrects }),
                    },
            );
            if (!parsed.success) {
              fail(
                'Check positive amounts and invoice limits. Use 3–40 letters, numbers, slashes or hyphens for both references. Select at least one invoice when allocating.',
              );
              return;
            }
            fail('');
            save(parsed.data);
          }}
        >
          {kind === 'receipt' ? (
            <>
              <p>
                Use only the fictional voucher or transaction supplied for this customer and
                warehouse.
              </p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <label>
                  Payment method
                  <select className={field} name="method">
                    {paymentMethods.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Payment date (Nairobi)
                  <input
                    type="date"
                    required
                    className={field}
                    name="day"
                    max={data.day}
                    defaultValue={data.day}
                  />
                </label>
                <label>
                  Amount (KES)
                  <input
                    inputMode="decimal"
                    placeholder="0.00"
                    required
                    className={field}
                    value={amount}
                    onChange={(e) => enter(e.target.value)}
                  />
                </label>
                <label>
                  Voucher or transaction reference
                  <input className={field} name="reference" required maxLength={40} />
                </label>
                <label>
                  Test evidence ID
                  <input className={field} name="evidence" required maxLength={40} />
                </label>
                {replace.length > 0 && (
                  <label>
                    Replaces reversed receipt
                    <select className={field} name="corrects">
                      <option value="">Separate payment</option>
                      {replace.map((r) => (
                        <option key={r.number}>{r.number}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            </>
          ) : (
            <label className="block">
              Source
              <select
                required
                className={field}
                value={source}
                onChange={(e) => {
                  select(e.target.value);
                  split({});
                }}
              >
                <option value="">Choose a source</option>
                {candidates.map((r) => (
                  <option key={r.number} value={r.number}>
                    {r.number} · {kes(kind === 'reverse' ? r.cents : r.remaining)}
                    {r.invoice ? ' for ' + r.invoice : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
          {kind === 'reverse' ? (
            <>
              <p>
                Reverse the entire original payment and all its applications. Prepare any
                replacement separately. No refund.
              </p>
              {from && (
                <p>
                  Reopen {kes(from.applied)} on invoices and remove {kes(from.remaining)} in
                  advances.
                </p>
              )}
              <label>
                Reason for reversal
                <input className={field} name="reason" required minLength={6} maxLength={160} />
              </label>
            </>
          ) : (
            <>
              {has(g.allocate) && eligible.length > 0 && (
                <fieldset className="grid gap-3 sm:grid-cols-2">
                  <legend className="py-2 font-semibold">Apply to open invoices in KES</legend>
                  {eligible.map((r) => (
                    <label key={r.number}>
                      {r.number} · Due {kes(r.remaining)}
                      <input
                        className={field}
                        placeholder="Leave blank to skip"
                        inputMode="decimal"
                        value={values[r.number] ?? ''}
                        onChange={(e) => split({ ...values, [r.number]: e.target.value })}
                      />
                    </label>
                  ))}
                </fieldset>
              )}
              <p role="status" className="rounded-lg bg-slate-50 p-3">
                {preview
                  ? 'Apply ' +
                    kes(preview.applied) +
                    ' · ' +
                    (kind === 'receipt' ? 'Advance ' : 'Unused ') +
                    kes(preview.funds - preview.applied)
                  : 'Use positive amounts up to the available funds and each invoice balance, with at most two decimal places.'}
              </p>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <button className={primary}>Send for independent review</button>
        </form>
      )}
    </div>
  );
}
