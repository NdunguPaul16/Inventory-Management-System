import { useState } from 'react';
import {
  kesText,
  privateReference,
  simulationHolds,
  simulationGroups,
  simulationResponse,
  simulationShares,
  simulationTotal,
  simulationWarning,
  type Simulation,
  type SimulationCommand,
  type SimulationRevision,
} from '@ims/shared';
import { useAuth } from '../auth/auth-context';
import { ApiRequestError } from '../../lib/api';
import { ExperienceDetails } from '../../components/Experience';
import { field, primary, secondary } from './display';

const at = (v: string) =>
  new Date(v).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' }) + ' EAT';
const amounts = (v: SimulationRevision['totals']) =>
  'KES ' +
  kesText(v.netCents) +
  ' net + ' +
  kesText(v.taxCents) +
  ' tax = ' +
  kesText(v.grossCents);
function Evidence({ result }: { result: Simulation }) {
  const { order, history } = result;
  return (
    <ExperienceDetails title="Original terms, reconciliation and revisions">
      <div className="space-y-3 text-sm">
        <p>
          {order.draftNumber} v{order.version} · Approved {at(order.approvedAt)} · Tax-exclusive ·{' '}
          {order.assessment.day} · Policy {order.assessment.version}
        </p>
        <p>Approved order · {amounts(order.assessment)}</p>
        {result.current &&
          simulationGroups(order.assessment, result.current.lines).map(
            ({ treatment, ...value }) => (
              <p key={treatment.classification + String(treatment.rateBps)}>
                Saved share · {treatment.classification}{' '}
                {treatment.rateBps !== null && kesText(treatment.rateBps) + '%'} · {amounts(value)}
              </p>
            ),
          )}
        {order.lines.map((l, i) => {
          const row = result.lines[i]!,
            tax = order.assessment.lines[i]!;
          return (
            <div key={i}>
              <strong>
                {i + 1}. {l.sku} · {l.quantity} {l.unit} at KES {kesText(l.unitCents)} each
              </strong>
              <p>
                1 {l.unit} = {l.factor} {l.baseUnit} · {tax.treatment.classification}{' '}
                {tax.treatment.rateBps !== null && kesText(tax.treatment.rateBps) + '%'}
              </p>
              <p>
                Verified handover · {row.handedOver} {l.baseUnit}
              </p>
              <p>
                Unclaimed delivery · {row.unclaimed.base} {l.baseUnit} · {amounts(row.unclaimed)}
              </p>
              <p>
                Order left after active drafts · {row.remaining.base} {l.baseUnit} ·{' '}
                {amounts(row.remaining)}
              </p>
            </div>
          );
        })}
        {result.deliveries.map((d) => (
          <p key={d.number}>
            {d.number} ·{' '}
            {d.handedOverAt ? 'Handed over ' + at(d.handedOverAt) : 'No verified handover'}
          </p>
        ))}
        <p>
          Each share uses the original net and tax separately. Subtract earlier shares from each
          rounded cumulative amount.
        </p>
        <ol className="divide-y divide-slate-200">
          {history.map((r) => (
            <li className="py-2" key={r.reference + r.revision}>
              <strong>
                {r.reference} · Revision {r.revision} · {r.status}
              </strong>
              <p>
                {at(r.at)} · {amounts(r.totals)}
              </p>
              {r.lines.map((l, i) => (
                <p key={i}>
                  {order.lines[i]!.sku} · {l.base} {order.lines[i]!.baseUnit} · {amounts(l)}
                </p>
              ))}
              {r.reason && <p>Reason · {r.reason}</p>}
            </li>
          ))}
        </ol>
      </div>
    </ExperienceDetails>
  );
}

function Portions({
  result,
  busy,
  send,
}: {
  result: Simulation;
  busy: boolean;
  send: (c: SimulationCommand) => void;
}) {
  const { order, actions, current } = result;
  const editing = actions.includes('edit') && current;
  const [values, setValues] = useState(() =>
    result.lines.map((_, i) => (editing ? editing.lines[i]!.base : '0')),
  );
  const portions = result.lines.map((row, i) => {
    const line = order.lines[i]!,
      { netCents, taxCents, grossCents } = order.assessment.lines[i]!;
    try {
      return simulationShares(
        line,
        { netCents, taxCents, grossCents },
        row.whole,
        row.handedOver,
        row.prior.base,
        values[i]!,
      );
    } catch {
      return null;
    }
  });
  const totals = portions.every((p) => p !== null)
    ? simulationTotal(portions.map((p) => p.draft))
    : null;
  const valid = totals && portions.some((p) => p?.draft.base !== '0');
  return (
    <div className="space-y-3">
      <h4 className="font-semibold">
        {editing ? 'Revise this portion' : 'Choose quantities for a new draft'}
      </h4>
      <p>
        Enter base units for each line. Use 0 to skip a line. Only verified deliveries can be
        allocated.
      </p>
      <button
        type="button"
        className={secondary}
        disabled={busy}
        onClick={() => setValues(result.lines.map((l) => l.available.base))}
      >
        Use all eligible quantities
      </button>
      {order.lines.map((l, i) => {
        const row = result.lines[i]!,
          p = portions[i],
          help = 'simulation-' + order.id + '-' + i;
        return (
          <div key={i} className="border-t border-slate-200 pt-3">
            <label className="block font-medium">
              {i + 1}. {l.name} · Quantity in {l.baseUnit}
              <input
                required
                className={field + ' max-w-xs'}
                inputMode="decimal"
                disabled={busy || row.available.base === '0'}
                value={values[i]}
                aria-describedby={help}
                aria-invalid={!p}
                onChange={(e) => setValues(values.map((v, j) => (i === j ? e.target.value : v)))}
              />
            </label>
            <div id={help}>
              <p>
                Eligible for this draft · {row.available.base} {l.baseUnit} · KES{' '}
                {kesText(row.available.grossCents)}
              </p>
              {l.unit !== l.baseUnit && (
                <p>
                  Use whole {l.unit} packs of {l.factor} {l.baseUnit}.
                </p>
              )}
              {row.whole && <p>Serialized items require whole units.</p>}
              {p ? (
                <p>
                  Selected {p.draft.quantity} {l.unit} · {amounts(p.draft)} · Left to allocate{' '}
                  {p.eligibleAfter.base} {l.baseUnit}
                </p>
              ) : (
                <p role="alert">Check the quantity, pack size and eligible limit.</p>
              )}
            </div>
          </div>
        );
      })}
      <p className="font-semibold" aria-live="polite">
        {totals
          ? 'Draft total · ' + amounts(totals)
          : 'Resolve invalid quantities to see the total.'}
      </p>
      <button
        type="button"
        className={primary}
        disabled={busy || !valid}
        onClick={() => {
          const basis = {
            requestId: crypto.randomUUID(),
            binding: result.binding,
            quantities: values,
          };
          send(
            editing
              ? {
                  ...basis,
                  action: 'edit',
                  reference: editing.reference,
                  revision: editing.revision,
                }
              : { ...basis, action: 'create' },
          );
        }}
      >
        {editing ? 'Save revised simulation' : 'Save private draft'}
      </button>
    </div>
  );
}

function Decision({
  result,
  busy,
  send,
}: {
  result: Simulation;
  busy: boolean;
  send: (c: SimulationCommand) => void;
}) {
  const [reason, setReason] = useState('');
  const { actions, current } = result;
  if (!current || !actions.some((k) => k === 'withdraw' || k === 'approve' || k === 'reject'))
    return null;
  return (
    <div className="space-y-2 border-t border-slate-200 pt-3">
      <label className="block font-medium">
        Reason for decision (required, 3–200 characters)
        <input
          value={reason}
          disabled={busy}
          className={field}
          maxLength={200}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <p>
        Keep private identifiers out of the reason. Withdrawal or rejection releases this draft’s
        allocation.
      </p>
      <div className="flex flex-wrap gap-2">
        {(['approve', 'reject', 'withdraw'] as const)
          .filter((a) => actions.includes(a))
          .map((action) => (
            <button
              type="button"
              key={action}
              className={action === 'approve' ? primary : secondary}
              disabled={busy || reason.trim().length < 3}
              onClick={() =>
                send({
                  action,
                  reason,
                  revision: current.revision,
                  reference: current.reference,
                  binding: result.binding,
                  requestId: crypto.randomUUID(),
                })
              }
            >
              {
                {
                  approve: 'Approve simulation only',
                  reject: 'Reject draft',
                  withdraw: 'Withdraw draft',
                }[action]
              }
            </button>
          ))}
      </div>
    </div>
  );
}
export function InvoiceSimulation({ orderId }: { orderId?: string }) {
  const { authorizedRequest } = useAuth();
  const [result, setResult] = useState<Simulation | null>(null);
  const [lookup, setLookup] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState<SimulationCommand | null>(null);
  const reference = privateReference.safeParse(lookup).data;
  const current = result?.current;
  async function run(command?: SimulationCommand) {
    if (!orderId && !reference) return;
    setBusy(true);
    setError('');
    setMessage('');
    const path =
      '/sales/reviews/simulations/' + (orderId ? 'prepare/' + orderId : 'review/' + reference);
    try {
      const { data } = await authorizedRequest(
        path,
        simulationResponse,
        command ? { method: 'POST', body: command } : undefined,
      );
      if (
        (orderId ? data.order.id !== orderId : data.current?.reference !== reference) ||
        data.lines.length !== data.order.lines.length
      )
        throw Error('Scope changed');
      setResult(data);
      setRetry(null);
      setMessage(
        command
          ? 'Request verified. Check the latest revision below.'
          : 'Eligibility checked. No invoice issued.',
      );
    } catch (e) {
      if (e instanceof ApiRequestError && [400, 401, 403, 404, 409].includes(e.status)) {
        setRetry(null);
        setResult(null);
        setError(
          e.status === 409
            ? 'Evidence or allocations changed. Reload and review quantities before retrying.'
            : e.status === 400
              ? 'Check the quantities and decision reason. Reload before retrying.'
              : 'Draft unavailable. Check the private reference, permissions and warehouse access.',
        );
      } else {
        setRetry(command ?? null);
        setResult(null);
        setError(
          command
            ? 'Save outcome unknown. Retry this same request to check the result.'
            : 'Unable to verify the draft. Check the connection and try again.',
        );
      }
    } finally {
      setBusy(false);
    }
  }
  const props = { busy, send: (cmd: SimulationCommand) => void run(cmd) };
  return (
    <section
      className="mb-4 space-y-3 rounded-xl border border-slate-200 bg-white p-4 [overflow-wrap:anywhere] print:hidden"
      aria-label="Private invoice simulation"
    >
      <h3 className="text-lg font-semibold">
        {orderId ? 'Draft invoice simulation' : 'Independent invoice review'}
      </h3>
      <p className="rounded-lg bg-amber-50 p-3 text-amber-950">{simulationWarning}</p>
      {!orderId && (
        <label className="block">
          Private draft reference
          <input
            className={field}
            placeholder="SIM-…"
            value={lookup}
            disabled={busy || !!retry}
            onChange={(e) => {
              setResult(null);
              setLookup(e.target.value);
              setMessage('');
              setError('');
            }}
          />
        </label>
      )}
      <button
        className={secondary}
        type="button"
        disabled={busy || (!orderId && !reference)}
        onClick={() => void run(retry ?? undefined)}
      >
        {retry
          ? 'Retry same request'
          : result
            ? 'Reload saved draft'
            : orderId
              ? 'Check draft eligibility'
              : 'Open private draft'}
      </button>
      {result && (
        <p className="text-sm">Reload replaces unsaved entries. Checked {at(result.checkedAt)}.</p>
      )}
      <p role="status">{busy ? 'Verifying draft…' : message}</p>
      {error && <p role="alert">{error}</p>}
      {result && (
        <div key={result.binding} className="space-y-3">
          <p className="font-semibold">
            {result.order.number} · {result.order.customer.name} · {result.order.warehouse}
          </p>
          {result.holds.length > 0 && (
            <div role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-950">
              <strong>Preparation on hold</strong>
              {result.holds.map((h) => (
                <p key={h}>{simulationHolds[h]}</p>
              ))}
            </div>
          )}
          {current && (
            <div className="space-y-1 rounded-lg bg-slate-50 p-3">
              <p className="select-all font-semibold">{current.reference}</p>
              <p>
                Revision {current.revision} · {current.status}
                {result.approval !== 'None' && ' · Review ' + result.approval}
              </p>
              {current.expiresAt && (
                <p>Review expires {at(current.expiresAt)}. Reload to recheck.</p>
              )}
              {current.lines.map((l, i) => (
                <p key={i}>
                  {result.order.lines[i]!.name} · {l.base} {result.order.lines[i]!.baseUnit} ·{' '}
                  {amounts(l)}
                </p>
              ))}
              <p className="font-semibold">Saved total · {amounts(current.totals)}</p>
              {current.status === 'Pending' && (
                <p>
                  {orderId
                    ? 'Give the private reference to a different authorized person. They can open it under Draft sales → Independent invoice review.'
                    : 'Compare the customer, quantities and amounts with the approved order before deciding.'}
                </p>
              )}
            </div>
          )}
          {!current && result.history.length > 0 && (
            <p>Last draft · {result.history.at(-1)!.status}</p>
          )}
          {result.actions.some((a) => a === 'create' || a === 'edit') ? (
            <Portions {...props} result={result} />
          ) : (
            <div>
              {result.lines.map((row, i) => (
                <p key={i}>
                  {result.order.lines[i]!.sku} · Unclaimed {row.unclaimed.base}{' '}
                  {result.order.lines[i]!.baseUnit} · KES {kesText(row.unclaimed.grossCents)}
                </p>
              ))}
            </div>
          )}
          <Evidence result={result} />
          <Decision {...props} result={result} />
        </div>
      )}
    </section>
  );
}
