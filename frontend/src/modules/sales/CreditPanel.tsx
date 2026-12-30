import { useCallback, useEffect, useRef, useState } from 'react';
import {
  z,
  creditCommand,
  creditDesk,
  creditAllocation,
  creditCopy,
  creditWarning,
  kesText,
  simulationTotal,
  type CreditCommand,
  type CreditDesk,
  type CreditRecord,
  type CommercialDocument,
} from '@ims/shared';
import { useAuth } from '../auth/auth-context';
import { ExperienceDetails } from '../../components/Experience';
import { field, primary, secondary } from './display';
import { PrintSimulation } from './CommercialDocument';

const time = (s: string) =>
  new Date(s).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' }) + ' EAT';
const money = (c: number) => 'KES ' + kesText(c);
const amounts = (n: CreditRecord['totals']) =>
  money(n.grossCents) + ' (' + kesText(n.netCents) + ' net + ' + kesText(n.taxCents) + ' tax)';
const response = z.strictObject({ data: creditDesk });
type Action = CreditCommand['action'];
function editor(
  data: CreditDesk,
  doc: CommercialDocument,
  values: string[],
  source?: CreditDesk['sources'][number],
) {
  if (!source || !values.some((q) => /[1-9]/.test(q))) return null;
  try {
    const preview = creditAllocation(
      doc,
      data.whole,
      data.prior.map((p) => p.base),
      values,
    );
    // Reuse the original quantity parser and exact scaled-integer limits for each source.
    for (const [i, row] of preview.lines.entries()) {
      const max = source.available[i]!;
      const [a, b = ''] = row.base.split('.'),
        [c, d = ''] = max.split('.');
      const scale = Math.max(b.length, d.length);
      if (BigInt(a! + b.padEnd(scale, '0')) > BigInt(c! + d.padEnd(scale, '0'))) return null;
    }
    return preview;
  } catch {
    return null;
  }
}

export function CreditPanel({ invoice, doc }: { invoice: string; doc: CommercialDocument }) {
  const { authorizedRequest } = useAuth();
  const [data, setData] = useState<CreditDesk | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [selected, select] = useState(''),
    [values, setValues] = useState<string[]>([]),
    [reason, setReason] = useState(''),
    [decision, setDecision] = useState('');
  const [confirm, setConfirm] = useState(false),
    [query, setQuery] = useState('');
  const [copy, setCopy] = useState<CreditRecord | null>(null);
  const close = useCallback(() => setCopy(null), []);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const current = data?.current;
  const source = data?.sources.find((s) => s.source === selected);
  const can = (a: CreditDesk['actions'][number]) => data?.actions.includes(a);
  const editing = can('create') || can('edit');
  const preview = data && editing ? editor(data, doc, values, source) : null;
  const dirty = !!(
    can('edit') &&
    current &&
    (reason.trim() !== current.reason || values.some((v, i) => v !== current.lines[i]?.base))
  );
  const matches = (n: CreditRecord) =>
    [n.number, n.reference, n.source].some((v) => v?.includes(query.toUpperCase().trim()));
  const saved = data?.history.filter((n) => n.status === 'Accepted' && matches(n)) ?? [];

  async function run(action: Action, note = current) {
    if (request.current || busy) return;
    const command = creditCommand.safeParse({
      action,
      ...(action !== 'history' && {
        binding: data?.binding,
        requestId: crypto.randomUUID(),
        ...(action === 'create'
          ? { source: selected }
          : { reference: note?.reference, version: note?.version }),
        ...(['create', 'edit'].includes(action) && { reason, quantities: values }),
        ...(['withdraw', 'approve', 'reject'].includes(action) && { reason: decision }),
        ...(action === 'issue' && { confirm }),
        ...(['lookup', 'print', 'excel'].includes(action) && { number: note?.number }),
      }),
    });
    if (!command.success) {
      setError('Check quantities and enter a clear reason in 3 to 200 characters.');
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setError('');
    setBusy(true);
    setCopy(null);
    try {
      const { data: v } = await authorizedRequest(
        '/sales/reviews/simulations/review/' + doc.source + '/credits',
        response,
        { method: 'POST', body: command.data, signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      if (
        v.invoice !== invoice ||
        [v.prior, v.remaining, v.whole, ...v.sources.flatMap((s) => [s.available, s.held])].some(
          (rows) => rows.length !== doc.lines.length,
        ) ||
        v.history.some((n) => n.invoice !== invoice || n.lines.length !== doc.lines.length) ||
        (v.current && !v.history.some((n) => JSON.stringify(n) === JSON.stringify(v.current))) ||
        doc.lines.some(
          (l, i) => v.prior[i]!.grossCents + v.remaining[i]!.grossCents !== l.grossCents,
        )
      )
        throw Error('Invoice changed');
      if (action === 'print' || action === 'excel') {
        const accepted = v.history.find(
          (n) => n.number === note?.number && n.status === 'Accepted',
        );
        if (
          !accepted ||
          !v.actions.includes(action) ||
          JSON.stringify(accepted) !== JSON.stringify(note)
        )
          throw Error('Copy unavailable');
        const comparison = creditCopy(doc, accepted);
        if (action === 'print') setCopy(accepted);
        else {
          const [{ invoiceWorkbook }, { downloadSheet }] = await Promise.all([
            import('./invoice-workbook'),
            import('../../lib/single-sheet'),
          ]);
          if (controller.signal.aborted) return;
          const flags: boolean[] = [];
          doc.lines.forEach((l, i) => (flags[l.line - 1] = v.whole[i]!));
          downloadSheet(
            invoiceWorkbook(comparison, flags, undefined, accepted),
            accepted.number + '-simulation.xlsx',
          );
        }
      }
      setData(v);
      setConfirm(false);
      setDecision('');
      const next = v.current;
      select(
        next?.source ??
          v.sources.find((s) => s.available.some((q) => /[1-9]/.test(q)))?.source ??
          v.sources[0]?.source ??
          '',
      );
      setReason(next?.reason ?? '');
      setValues(next?.lines.map((l) => l.base) ?? v.remaining.map(() => '0'));
      if (action !== 'print' && action !== 'excel') setQuery('');
    } catch (e) {
      setData(null);
      setCopy(null);
      setConfirm(false);
      setError(
        e instanceof RangeError
          ? 'Excel cannot represent these amounts exactly. Use the saved figures.'
          : action === 'history'
            ? 'Unable to verify credit history. Check access and reload.'
            : 'Result unverified. Reopen credit history before continuing. Check the saved number instead of issuing again.',
      );
    } finally {
      request.current = null;
      setBusy(false);
    }
  }
  return (
    <section
      className="space-y-3 rounded-xl border border-slate-300 p-4 text-sm [overflow-wrap:anywhere]"
      aria-label="Customer credits"
    >
      <h4 className="text-lg font-semibold">Customer credits</h4>
      <p>
        {invoice} · {doc.buyer.name} · {doc.warehouse} · {money(doc.grossCents)}
      </p>
      <button
        type="button"
        disabled={busy}
        className={secondary}
        onClick={() => void run('history')}
      >
        {data ? 'Reload credit history' : 'Review credits'}
      </button>
      {busy && <p role="status">Checking credit evidence…</p>}
      {error && <p role="alert">{error}</p>}
      {copy && <PrintSimulation doc={creditCopy(doc, copy)} close={close} credit={copy} />}
      {data && (
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          <legend className="w-full rounded-lg bg-amber-50 p-3 font-semibold text-amber-950">
            {creditWarning}
          </legend>
          <p>No refund, stock change or account entry. Only accepted credits count below.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <p className="rounded-lg bg-slate-50 p-3">
              Credited · {money(simulationTotal(data.prior).grossCents)}
            </p>
            <p className="rounded-lg bg-slate-50 p-3">
              Invoice less credits · {money(simulationTotal(data.remaining).grossCents)}
            </p>
          </div>
          {data.hold && (
            <p role="alert" className="bg-amber-50 p-3">
              {data.hold}
            </p>
          )}
          {current && (
            <div role="status" className="space-y-1 rounded-lg bg-blue-50 p-3">
              <strong>
                {current.status} · {current.number ?? current.reference}
              </strong>
              <p>
                {current.source} · {amounts(current.totals)} · {current.reason}
              </p>
              {current.decision && <p>Review · {current.decision}</p>}
              {current.status === 'Submitted' && (
                <p>A different verified person must review this claim.</p>
              )}
              {current.status === 'Approved' && current.expiresAt && (
                <p>Approval ends {time(current.expiresAt)}</p>
              )}
              {['Pending', 'Uncertain'].includes(current.status) && (
                <p>Check the saved number. Do not issue a replacement.</p>
              )}
            </div>
          )}
          {!data.sources.length && !current && (
            <p>No eligible posted return or verified quantity correction found.</p>
          )}
          {data.sources.length > 0 && (
            <label className="block">
              Credit source
              <select
                className={field}
                value={selected}
                disabled={!!current}
                onChange={(e) => {
                  select(e.target.value);
                  setValues(doc.lines.map(() => '0'));
                  setReason('');
                }}
              >
                {data.sources.map((s) => (
                  <option key={s.source} value={s.source}>
                    {s.source.startsWith('RT-') ? 'Restocked' : 'Overbilled'} · {s.source} ·{' '}
                    {s.site}
                  </option>
                ))}
              </select>
            </label>
          )}
          {source && (
            <p>
              {source.delivery} · {source.site} · Held goods are excluded.
            </p>
          )}
          {doc.lines.map((l, i) => (
            <div className="rounded-lg border border-slate-200 p-3" key={l.line}>
              <strong>
                {l.sku} · {l.description}
              </strong>
              <p>
                Billed {l.base} {l.baseUnit} · Credited {data.prior[i]!.base} · Uncredited{' '}
                {data.remaining[i]!.base}
              </p>
              {source && (
                <p>
                  Eligible {source.available[i]} {l.baseUnit} · Held {source.held[i]} {l.baseUnit}
                </p>
              )}
              {current && (
                <p>
                  Requested {current.lines[i]!.base} {l.baseUnit} ·{' '}
                  {money(current.lines[i]!.grossCents)}
                </p>
              )}
              {editing && source && source.available[i] !== '0' && (
                <label className="block max-w-xs">
                  Credit quantity · {l.sku} ({l.baseUnit})
                  <input
                    value={values[i]}
                    className={field}
                    inputMode="decimal"
                    onChange={(e) =>
                      setValues(values.map((v, k) => (k === i ? e.target.value : v)))
                    }
                  />
                  {l.unit !== l.baseUnit && (
                    <span>
                      Whole packs only · 1 {l.unit} = {l.factor} {l.baseUnit}
                    </span>
                  )}
                  {data.whole[i] && <span>Whole units only</span>}
                </label>
              )}
            </div>
          ))}
          {editing && source && (
            <div className="space-y-2">
              <button
                type="button"
                className={secondary}
                onClick={() => setValues(source.available)}
              >
                Use all eligible quantities
              </button>
              <p role="status">
                {preview
                  ? 'Proposed credit · ' + amounts(preview.totals) + ' · subject to tax checks'
                  : 'Enter eligible quantities using the original units. Use zero to leave a line out.'}
              </p>
              <label className="block">
                Reason for credit
                <input
                  className={field}
                  value={reason}
                  maxLength={200}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <button
                type="button"
                className={primary}
                disabled={!preview || reason.trim().length < 3 || (!!current && !dirty)}
                onClick={() => void run(current ? 'edit' : 'create')}
              >
                {current ? 'Save credit changes' : 'Save credit draft'}
              </button>
            </div>
          )}
          {can('submit') && (
            <button
              type="button"
              disabled={dirty}
              className={primary}
              onClick={() => void run('submit')}
            >
              {dirty ? 'Save changes before submitting' : 'Submit for independent review'}
            </button>
          )}
          {(can('approve') || can('reject') || can('withdraw')) && (
            <label className="block">
              Decision reason
              <input
                className={field}
                maxLength={200}
                value={decision}
                onChange={(e) => setDecision(e.target.value)}
              />
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            {(['approve', 'reject', 'withdraw'] as const).map(
              (a) =>
                can(a) && (
                  <button
                    key={a}
                    type="button"
                    className={a === 'approve' ? primary : secondary}
                    disabled={decision.trim().length < 3}
                    onClick={() => void run(a)}
                  >
                    {
                      {
                        approve: 'Approve credit',
                        reject: 'Reject credit',
                        withdraw: 'Withdraw claim',
                      }[a]
                    }
                  </button>
                ),
            )}
          </div>
          {can('issue') && (
            <>
              <label className="flex min-h-11 items-center gap-2">
                <input
                  type="checkbox"
                  checked={confirm}
                  onChange={(e) => setConfirm(e.target.checked)}
                />
                I verified the original invoice, source and proposed credit.
              </label>
              <button
                type="button"
                className={primary}
                disabled={!confirm}
                onClick={() => void run('issue')}
              >
                Record fictional credit
              </button>
            </>
          )}
          {can('lookup') && (
            <button type="button" className={primary} onClick={() => void run('lookup')}>
              Check saved credit outcome
            </button>
          )}
          {data.history.length > 0 && (
            <label className="block">
              Search credit history
              <input
                className={field}
                value={query}
                placeholder="Credit number, claim or source"
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          )}
          {saved.map((n) => (
            <div key={n.number} className="space-y-2 rounded-lg bg-emerald-50 p-3">
              <p className="font-semibold">
                Accepted · {n.number} · {money(n.totals.grossCents)}
              </p>
              <p>
                {n.source} · {time(n.at)}
              </p>
              <div className="flex flex-wrap gap-2">
                {can('print') && (
                  <button type="button" className={secondary} onClick={() => void run('print', n)}>
                    Print credit or save PDF
                  </button>
                )}
                {can('excel') && (
                  <button type="button" className={secondary} onClick={() => void run('excel', n)}>
                    Compare credit in Excel
                  </button>
                )}
              </div>
            </div>
          ))}
          {query && !data.history.some(matches) && <p>No matching credits.</p>}
          <ExperienceDetails title="Original prices, tax and credit history" keepOpen={!!query}>
            <p>
              {doc.reference} · {doc.order} · {doc.source}
            </p>
            {doc.lines.map((l) => (
              <p key={l.line}>
                {l.sku} · {money(l.unitCents)} per {l.unit} · Factor {l.factor} ·{' '}
                {l.treatment.classification} · {amounts(l)}
              </p>
            ))}
            {data.history.filter(matches).map((n) => (
              <div key={n.reference + n.version} className="border-t border-slate-200 py-2">
                <p>
                  {n.reference} · v{n.version} · {time(n.at)} · {n.status} {n.number} {n.receipt}
                </p>
                <p>
                  {n.reason} · {n.decision} · {amounts(n.totals)}
                </p>
                {n.lines.map((l, i) => (
                  <p key={i}>
                    {doc.lines[i]!.sku} · {l.base} {doc.lines[i]!.baseUnit} · Prior{' '}
                    {money(n.prior[i]!.grossCents)} · This claim {money(l.grossCents)} · Remainder{' '}
                    {money(n.remaining[i]!.grossCents)}
                  </p>
                ))}
              </div>
            ))}
          </ExperienceDetails>
        </fieldset>
      )}
    </section>
  );
}
