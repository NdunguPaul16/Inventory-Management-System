import { useCallback, useState } from 'react';
import { DocumentReview, PrintSimulation } from './CommercialDocument';
import { CreditPanel } from './CreditPanel';
import {
  kesText,
  checkPreparationTax,
  preparationHolds,
  commercialRights,
  privateReference,
  simulationHolds,
  simulationGroups,
  simulationResponse,
  simulationShares,
  simulationTotal,
  simulationWarning,
  type Simulation,
  type CommercialDocument,
  type TrialInvoice,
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
  billing,
  busy,
  send,
}: {
  result: Simulation;
  billing: boolean;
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
  const discrepancy =
    billing &&
    valid &&
    totals &&
    !checkPreparationTax(order, { lines: portions.map((p) => p!.draft), totals }).matches;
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
      {discrepancy && <p role="alert">{simulationHolds.allocation}</p>}
      <button
        type="button"
        className={primary}
        disabled={busy || !valid || !!discrepancy}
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

function FinalReview({
  result,
  busy,
  send,
  reviewer,
}: {
  result: Simulation;
  busy: boolean;
  send: (cmd: SimulationCommand) => void;
  reviewer: boolean;
}) {
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const { current, readiness } = result;
  if (!readiness || (!current && !readiness.records.length)) return null;
  const { records, holds, taxCheck, canPrepare } = readiness;
  const prepared =
    current &&
    records.find((r) => r.reference === current.reference && r.revision === current.revision);
  const ready =
    reviewer &&
    canPrepare &&
    !prepared &&
    !holds.length &&
    !result.holds.length &&
    taxCheck?.matches &&
    current?.status === 'Reviewed' &&
    result.approval === 'Current';
  return (
    <div className="space-y-3 border-t border-slate-200 pt-3">
      <h4 className="font-semibold">Final preparation check</h4>
      <p className="rounded-lg bg-amber-50 p-3 text-amber-950">{readiness.warning}</p>
      {current && (
        <>
          {holds.length > 0 && (
            <div role="status">
              {holds.map((k) => (
                <p key={k}>{preparationHolds[k]}</p>
              ))}
            </div>
          )}
          {taxCheck && !taxCheck.matches && (
            <p role="alert">
              Review the difference before proceeding. Allocated tax KES{' '}
              {kesText(current.totals.taxCents)}, line check KES {kesText(taxCheck.documentTax)},
              rate group check KES {kesText(taxCheck.groupedTax)}.
            </p>
          )}
          {!prepared && !holds.length && !ready && (
            <p>
              Send this private draft reference to an independent reviewer with final review access.
            </p>
          )}
          {ready && (
            <>
              <p>
                Compare the original order, quantities and tax. This step saves an internal record
                without using any more of the delivery.
              </p>
              <label className="block font-medium">
                Final review reason (3–200 characters)
                <input
                  className={field}
                  disabled={busy}
                  required
                  value={reason}
                  maxLength={200}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <p>Leave personal and private identifiers out of the reason.</p>
              <label className="flex min-h-11 items-center gap-2">
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0"
                  disabled={busy}
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                I checked this revision, delivery and totals.
              </label>
              <button
                type="button"
                className={primary}
                disabled={busy || !confirmed || reason.trim().length < 3}
                onClick={() =>
                  send({
                    action: 'prepare',
                    requestId: crypto.randomUUID(),
                    binding: result.binding,
                    reference: current.reference,
                    revision: current.revision,
                    reason,
                  })
                }
              >
                Save private snapshot
              </button>
            </>
          )}
        </>
      )}
      {records.map((r) => (
        <div className="rounded-lg bg-slate-50 p-3" key={r.preparation}>
          <p className="font-semibold">Private snapshot · {r.state}</p>
          <p className="select-all">{r.preparation}</p>
          <p>
            {r.reference} · Revision {r.revision} · {amounts(r.totals)}
          </p>
          <p>Approval deadline {at(r.expiresAt)}. Reload to recheck.</p>
        </div>
      ))}
      <ExperienceDetails title="Final review history and tax checks">
        <div className="space-y-2 text-sm">
          <p>
            Original tax policy {result.order.assessment.version} · Tax-exclusive KES · Half up by
            line. Each rate group is checked separately.
          </p>
          {taxCheck?.lines.map((v, i) => (
            <p key={i}>
              Line {i + 1} ·{' '}
              {v.exactNet ? 'Price extension matches' : 'Price extension needs review'} · Allocated
              tax KES {kesText(v.allocatedTax)} · Line check KES {kesText(v.expectedTax)}
            </p>
          ))}
          {taxCheck && (
            <p>
              Tax by line KES {kesText(taxCheck.documentTax)} · By rate group KES{' '}
              {kesText(taxCheck.groupedTax)}
            </p>
          )}
          {records.map((r) => (
            <div key={r.preparation}>
              <p>
                {r.preparation} · Independent review recorded {at(r.at)}
              </p>
              <p>Final review reason · {r.reason}</p>
            </div>
          ))}
          <p>
            No official number or external fiscal reference. Fiscal submission and settlement are
            disabled. Refer conflicting amounts or unknown prior claims for reconciliation.
          </p>
        </div>
      </ExperienceDetails>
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
export function InvoiceSimulation({
  orderId,
  review,
}: {
  orderId?: string;
  review?: { initial: Simulation; back: () => void };
}) {
  const { authorizedRequest, user } = useAuth();
  const [result, setResult] = useState<Simulation | null>(review?.initial ?? null);
  const [lookup, setLookup] = useState(review?.initial.current?.reference ?? '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState<{
    command: SimulationCommand;
    payload?: string | null;
  } | null>(null);
  const [copy, setCopy] = useState<{ doc: CommercialDocument; invoice?: TrialInvoice } | null>(
    null,
  );
  const close = useCallback(() => setCopy(null), []);
  const reference = privateReference.safeParse(lookup).data;
  const current = result?.current;
  async function run(command?: SimulationCommand) {
    if (!orderId && !reference) return;
    const expectedPayload = result?.document?.payload ?? retry?.payload;
    setBusy(true);
    setCopy(null);
    setError('');
    setMessage('');
    const path =
      '/sales/reviews/simulations/' +
      (orderId ? (review ? 'billing/' : 'prepare/') + orderId : 'review/' + reference);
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
      if (
        command?.action === 'trialIssue' ||
        command?.action === 'trialLookup' ||
        command?.action === 'trialPrint' ||
        command?.action === 'trialExcel'
      ) {
        const d = data.document,
          invoice = d?.issuance?.invoice;
        if (
          !d?.record ||
          !expectedPayload ||
          d.payload !== expectedPayload ||
          !invoice ||
          d.record.source !== command.reference ||
          d.record.revision !== command.revision ||
          d.record.preparation !== command.preparation ||
          ('number' in command && invoice.number !== command.number) ||
          JSON.stringify(d.record) !== JSON.stringify(result?.document?.record)
        )
          throw Error('Reopen original evidence');
      }
      if (
        command?.action === 'preview' ||
        command?.action === 'excel' ||
        command?.action === 'trialPrint' ||
        command?.action === 'trialExcel'
      ) {
        const d = data.document;
        const issued = 'number' in command ? d?.issuance?.invoice : null;
        const exporting = command.action === 'trialExcel' || command.action === 'excel';
        if (
          !d ||
          (issued
            ? !(
                issued.history.at(-1)?.state === 'accepted' &&
                (exporting ? d.issuance?.canExport : d.issuance?.canPrint)
              )
            : !(command.action === 'excel'
                ? d.canExport && d.history.at(-1)?.state === 'matched' && d.history.at(-1)?.receipt
                : d.canPrint) ||
              d.hold ||
              data.approval !== 'Current' ||
              data.holds.length ||
              !data.readiness?.taxCheck?.matches ||
              data.readiness.holds.length ||
              !data.readiness?.records.some(
                (r) =>
                  r.state === 'Current' &&
                  r.preparation === command.preparation &&
                  r.revision === command.revision &&
                  r.reference === command.reference,
              )) ||
          !d.record ||
          !d.payload ||
          d.record.source !== reference ||
          d.record.revision !== command.revision ||
          d.record.preparation !== command.preparation ||
          d.payload !== expectedPayload
        ) {
          setRetry(null);
          setResult(null);
          setError('Document evidence changed. Reopen the draft and review it before continuing.');
          return;
        }
        if (!exporting) setCopy({ doc: d.record, ...(issued && { invoice: issued }) });
        else {
          setRetry(null);
          setResult(data);
          try {
            const [{ invoiceWorkbook }, { downloadSheet }] = await Promise.all([
              import('./invoice-workbook'),
              import('../../lib/single-sheet'),
            ]);
            const bytes = invoiceWorkbook(
              d.record,
              data.lines.map((l) => l.whole),
              issued ?? undefined,
            );
            downloadSheet(bytes, (issued?.number ?? d.record.reference) + '-simulation.xlsx');
            setMessage('Excel comparison prepared. Local changes cannot update Inventory.');
          } catch (e) {
            setError(
              e instanceof RangeError
                ? 'This copy exceeds Excel’s exact calculation limits. Review the original amounts here.'
                : 'Excel download unavailable. Check the connection and try again.',
            );
          }
          return;
        }
      }
      setResult(data);
      setRetry(null);
      setMessage(
        data.document?.issuance?.invoice
          ? 'Original fictional record verified. Check its saved result below.'
          : command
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
      } else if (command?.action.startsWith('trial')) {
        setRetry(null);
        setResult(null);
        setError(
          'Result unverified. Open the private draft again to check the saved number. Do not submit a replacement.',
        );
      } else {
        setRetry(command ? { command, payload: expectedPayload } : null);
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
      {review && (
        <button className={secondary + ' mr-2'} disabled={busy} onClick={review.back}>
          {orderId ? 'Back to billing readiness' : 'Back to reconciliation'}
        </button>
      )}
      {!orderId && !review && (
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
        onClick={() => void run(retry?.command)}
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
      {copy && <PrintSimulation {...copy} close={close} />}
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
            <Portions {...props} billing={!!orderId && !!review} result={result} />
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
          {!orderId &&
            user?.permissions.includes(commercialRights.creditHistory) &&
            result.document?.record &&
            result.document.issuance?.invoice?.history.at(-1)?.state === 'accepted' && (
              <CreditPanel
                key={result.document.issuance.invoice.number}
                invoice={result.document.issuance.invoice.number}
                doc={result.document.record}
              />
            )}
          <Decision {...props} result={result} />
          <FinalReview
            result={result}
            {...props}
            reviewer={!orderId && !!user?.permissions.includes(commercialRights.finalReview)}
          />
          {!orderId &&
            user?.permissions.includes(commercialRights.document) &&
            user.permissions.includes(commercialRights.finalReview) && (
              <DocumentReview result={result} {...props} />
            )}
        </div>
      )}
    </section>
  );
}
