import { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  documentWarning,
  trialWarning,
  creditWarning,
  type CreditRecord,
  simulationTotal,
  type TrialInvoice,
  kesText,
  type CommercialDocument,
  type Simulation,
  type SimulationCommand,
} from '@ims/shared';
import { ExperienceDetails } from '../../components/Experience';
import { PrintCopy } from './DraftDocument';
import { primary, secondary } from './display';

const at = (stamp: string) =>
  new Date(stamp).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' }) + ' EAT';
const holdText = {
  parties: 'Ask the reviewer to verify the fictional seller, customer and warehouse, then reload.',
  approval: 'Check the draft approval, tax checks and private snapshot before continuing.',
  changed: 'The saved document no longer matches the evidence. Ask for independent review.',
  prior: 'An older document may overlap this allocation. Reconcile the earlier record first.',
};
const outcomes = {
  pending: 'Ready for a local check. Nothing will be submitted.',
  matched: 'Local match confirmed. No invoice issued.',
  rejected: 'Mock rejected. Review the original evidence with a supervisor.',
  uncertain: 'Outcome unknown. Look for an acknowledgement before trying again.',
  retryable: 'No mock submission found. Retry only if a check is offered below.',
  conflict: 'Conflicting mock evidence. Stop and reconcile the references with a supervisor.',
  cancelled: 'Mock cancelled. Keep this reference for review.',
};
function Sheet({
  doc,
  invoice,
  credit,
}: {
  doc: CommercialDocument;
  invoice?: TrialInvoice;
  credit?: CreditRecord;
}) {
  return (
    <table className="commercial-sheet w-full table-fixed text-left text-sm [overflow-wrap:anywhere]">
      <thead>
        <tr>
          <th className="border-y-2 border-amber-700 bg-amber-50 p-3 text-base text-amber-950">
            {credit
              ? creditWarning + ' · ' + credit.number
              : invoice
                ? invoice.warning + ' · ' + invoice.number
                : documentWarning + ' · ' + doc.reference}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td className="space-y-1 py-3">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-1 border-b border-slate-300 pb-2">
              <strong className="text-lg text-slate-900">Inventory inc</strong>
              <span className="font-semibold">
                {credit ? 'Customer credit simulation' : 'Commercial invoice simulation'}
              </span>
            </div>
            <p>
              {credit ? 'Original invoice' : 'Generated'} {at(doc.generatedAt)} · Supply{' '}
              {at(doc.suppliedAt)}
            </p>
            {credit && (
              <>
                <p>
                  {credit.invoice} · {credit.source} · {credit.reference}
                </p>
                <p>
                  Accepted {at(credit.at)} · {credit.receipt}
                </p>
                <p>
                  {credit.reason} · {credit.decision}
                </p>
              </>
            )}
            {invoice && (
              <p>
                Original copy {doc.reference} · Recorded {at(invoice.history[0]!.at)} ·{' '}
                {invoice.history.at(-1)!.state} {invoice.history.at(-1)!.receipt}
              </p>
            )}
            {invoice?.returnReview && (
              <p>Original figures preserved. Review any credit separately.</p>
            )}
            <p>
              <strong>Seller</strong> · {doc.seller.name} · {doc.seller.address} ·{' '}
              {doc.seller.marker}
            </p>
            <p>
              <strong>Buyer</strong> · {doc.buyer.name} · {doc.customerNo} · {doc.buyer.address} ·{' '}
              {doc.buyer.marker}
            </p>
            <p>
              {doc.order} · {doc.warehouse} · {doc.deliveries.join(', ')}
            </p>
          </td>
        </tr>
        {doc.lines.map((l) => (
          <tr key={l.line} className="break-inside-avoid">
            <td className="border-t border-slate-200 py-3">
              <div className="flex flex-wrap justify-between gap-2 font-semibold">
                <span>
                  {l.line}. {l.sku} · {l.description}
                </span>
                <span>KES {kesText(l.grossCents)}</span>
              </div>
              <p>
                {l.quantity} {l.unit} × KES {kesText(l.unitCents)} excluding tax
              </p>
              <p>
                Net {kesText(l.netCents)} · Tax {kesText(l.taxCents)} · {l.treatment.classification}{' '}
                {l.treatment.rateBps !== null && kesText(l.treatment.rateBps) + '%'}
              </p>
            </td>
          </tr>
        ))}
        <tr className="break-inside-avoid">
          <td className="border-t-2 border-slate-500 py-3">
            <p>
              Net KES {kesText(doc.netCents)} · Tax KES {kesText(doc.taxCents)} · No discounts
            </p>
            <p className="text-lg font-semibold">Simulation total KES {kesText(doc.grossCents)}</p>
            {credit && (
              <p>
                Prior credits KES {kesText(simulationTotal(credit.prior).grossCents)} · Invoice less
                credits KES {kesText(simulationTotal(credit.remaining).grossCents)} · No refund or
                stock change
              </p>
            )}
            <p className="mt-2 font-semibold">Tax breakdown in KES</p>
            {[
              ...new Set(
                doc.lines.map((l) => l.treatment.classification + '/' + l.treatment.rateBps),
              ),
            ].map((key) => {
              const lines = doc.lines.filter(
                (l) => l.treatment.classification + '/' + l.treatment.rateBps === key,
              );
              const { classification, rateBps } = lines[0]!.treatment;
              return (
                <p key={key}>
                  {classification} {rateBps !== null && kesText(rateBps) + '%'} · Net{' '}
                  {kesText(lines.reduce((sum, l) => sum + l.netCents, 0))} · Tax{' '}
                  {kesText(lines.reduce((sum, l) => sum + l.taxCents, 0))}
                </p>
              );
            })}
            <p>
              {credit ? 'Invoice review' : 'Independent review'} {at(doc.reviewedAt)} ·{' '}
              {doc.preparation}
            </p>
            <p>
              Private draft {doc.source} · Revision {doc.revision}
            </p>
            <p>For fictional review only. No tax claim or payment due.</p>
          </td>
        </tr>
      </tbody>
    </table>
  );
}
export function PrintSimulation({
  doc,
  close,
  invoice,
  credit,
}: {
  doc: CommercialDocument;
  close: () => void;
  invoice?: TrialInvoice;
  credit?: CreditRecord;
}) {
  return createPortal(
    <PrintCopy close={close}>
      <style>{`@media print {
        @page {size: A4 portrait; margin: 14mm 14mm 19mm;
          @bottom-left {content: "${credit ? creditWarning : invoice ? trialWarning : documentWarning}";font: bold 9pt sans-serif;}
          @bottom-right {content: "Page " counter(page) " of " counter(pages);font: 9pt sans-serif;}
        }
        .commercial-sheet {font:10pt/1.4 Arial,sans-serif;color:#11213e;width:100%;border-collapse:collapse}
        .commercial-sheet thead {display:table-header-group;break-inside:avoid}
        .commercial-sheet th {border:1.5pt solid #11213e;color:#11213e;padding:9pt}
        .commercial-sheet tr {break-inside:avoid}
        .commercial-sheet td {padding:7pt 0}
      }`}</style>
      <Sheet doc={doc} {...(invoice && { invoice })} {...(credit && { credit })} />
    </PrintCopy>,
    document.body,
  );
}
const resultText = {
  pending: 'Pending. Look up the saved result before doing anything else.',
  uncertain: 'Result unknown. Check this same reference again. Never create a replacement.',
  accepted: 'Accepted in the simulation. No payment is due.',
  rejected: 'Rejected. Keep the reference and ask a supervisor to review the evidence.',
  conflict: 'Conflicting evidence. Stop and reconcile the original with a supervisor.',
};
function Issuance({
  status,
  doc,
  binding,
  busy,
  send,
}: {
  status: NonNullable<NonNullable<Simulation['document']>['issuance']>;
  doc: CommercialDocument;
  binding: string;
  busy: boolean;
  send: (c: SimulationCommand) => void;
}) {
  const [checked, setChecked] = useState(false);
  const { invoice, canStart, canPrint, canExport, canLookup, priorHold } = status;
  const outcome = invoice?.history.at(-1);
  const base = () => ({
    binding,
    requestId: crypto.randomUUID(),
    preparation: doc.preparation,
    reference: doc.source,
    revision: doc.revision,
  });
  return (
    <section
      aria-label="Fictional issuance"
      className="space-y-3 rounded-xl border border-slate-300 bg-slate-50 p-4"
    >
      <h5 className="font-semibold">{invoice ? invoice.number : 'Confirm a fictional invoice'}</h5>
      <p className="text-sm">
        {doc.buyer.name} · {doc.warehouse} · KES {kesText(doc.grossCents)} · No fiscal value
      </p>
      {invoice && outcome ? (
        <>
          <p role="status" className="font-semibold">
            {resultText[outcome.state]}
          </p>
          {invoice.returnReview && (
            <p role="alert">
              Physical return recorded. Review credit separately. The original amounts stay
              unchanged.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {canLookup && (
              <button
                type="button"
                className={primary}
                disabled={busy}
                onClick={() => send({ ...base(), action: 'trialLookup', number: invoice.number })}
              >
                Look up saved result
              </button>
            )}
            {canPrint && (
              <button
                type="button"
                className={secondary}
                disabled={busy}
                onClick={() => send({ ...base(), action: 'trialPrint', number: invoice.number })}
              >
                Print fictional invoice or save PDF
              </button>
            )}
            {canExport && (
              <button
                type="button"
                className={secondary}
                disabled={busy}
                onClick={() => send({ ...base(), action: 'trialExcel', number: invoice.number })}
              >
                Compare fictional invoice in Excel
              </button>
            )}
          </div>
          {!canLookup && ['pending', 'uncertain'].includes(outcome.state) && (
            <p>Ask an authorized reviewer to check this saved number.</p>
          )}
          {canPrint && (
            <p className="text-sm">Choose A4 portrait. Turn off browser headers and footers.</p>
          )}
          {canExport && (
            <p className="text-sm">
              Change quantities and prices locally. Your saved figures stay protected.
            </p>
          )}
          <ExperienceDetails title="Fictional issue and recovery history">
            <ol>
              {invoice.history.map((r, i) => (
                <li key={i}>
                  {at(r.at)} · {r.state} {r.receipt}
                </li>
              ))}
            </ol>
          </ExperienceDetails>
        </>
      ) : canStart ? (
        <>
          <p>
            Approval and local match verified. Confirm once to freeze this share and keep its
            number, even if rejected.
          </p>
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={checked}
              disabled={busy}
              onChange={(e) => setChecked(e.target.checked)}
            />
            I checked the buyer, handovers and amounts for this simulation.
          </label>
          <button
            type="button"
            disabled={!checked || busy}
            className={primary}
            onClick={() => send({ ...base(), action: 'trialIssue', confirm: true })}
          >
            Record fictional invoice
          </button>
        </>
      ) : (
        <p>
          {priorHold
            ? 'Reconcile earlier allocations before issuing this share.'
            : 'The authorized final reviewer needs a current approval and matching local check.'}
        </p>
      )}
    </section>
  );
}
export function DocumentReview({
  result,
  busy,
  send,
}: {
  result: Simulation;
  busy: boolean;
  send: (c: SimulationCommand) => void;
}) {
  const [checked, setChecked] = useState(false);
  const { document: status, current, readiness } = result;
  if (!status || !current) return null;
  const snap = readiness?.records.find(
    (r) => r.reference === current.reference && r.revision === current.revision,
  );
  const { record, history, hold } = status;
  if (!snap && !record) return null;
  const state = history.at(-1)?.state;
  function run(action: 'document' | 'mock' | 'preview' | 'excel') {
    if (current && snap && !hold)
      send({
        action,
        reference: current.reference,
        revision: current.revision,
        preparation: snap.preparation,
        binding: result.binding,
        requestId: crypto.randomUUID(),
      });
  }
  return (
    <section
      aria-label="Commercial document review"
      className="space-y-3 border-t border-slate-300 pt-4"
    >
      <h4 className="text-lg font-semibold">Fictional commercial document</h4>
      {!record && (
        <p className="rounded-lg bg-amber-50 p-3 font-semibold text-amber-950">{documentWarning}</p>
      )}
      {hold && !status.issuance?.invoice && <p role="alert">{holdText[hold]}</p>}
      {hold && status.issuance?.invoice && (
        <p>Preparation is closed. Review the original fictional record below.</p>
      )}
      {status.available && !hold && (
        <>
          <p>
            Compare the approved quantities and totals above with the original order. This creates
            one private copy for local checks.
          </p>
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={checked}
              disabled={busy}
              onChange={(e) => setChecked(e.target.checked)}
            />
            I verified the quantities and totals for this copy
          </label>
          <button
            type="button"
            className={primary}
            disabled={busy || !checked}
            onClick={() => run('document')}
          >
            Create fictional document
          </button>
        </>
      )}
      {record && (
        <>
          <Sheet
            doc={record}
            {...(status.issuance?.invoice && { invoice: status.issuance.invoice })}
          />
          {status.issuance && (status.issuance.invoice || state === 'matched') && (
            <Issuance
              doc={record}
              status={status.issuance}
              binding={result.binding}
              busy={busy}
              send={send}
            />
          )}
          {state && !status.issuance?.invoice && (
            <p role="status" className="rounded-lg bg-slate-100 p-3">
              {outcomes[state]}
            </p>
          )}
          {!hold && !status.issuance?.invoice && (
            <div className="flex flex-wrap gap-2">
              {status.canCheck && (
                <button
                  type="button"
                  className={primary}
                  disabled={busy}
                  onClick={() => run('mock')}
                >
                  {state === 'uncertain'
                    ? 'Reconcile local result'
                    : state === 'retryable'
                      ? 'Retry local check'
                      : 'Run local check'}
                </button>
              )}
              {status.canPrint && (
                <button
                  type="button"
                  className={secondary}
                  disabled={busy}
                  onClick={() => run('preview')}
                >
                  Print simulation preview
                </button>
              )}
              {status.canExport && state === 'matched' && (
                <button
                  type="button"
                  className={secondary}
                  disabled={busy}
                  onClick={() => run('excel')}
                >
                  Download Excel comparison
                </button>
              )}
            </div>
          )}
          {!hold && !status.issuance?.invoice && status.canPrint && (
            <p className="text-sm">
              Use A4 portrait and turn off browser headers and footers. Choose Save as PDF for a
              digital copy.
            </p>
          )}
          {!hold && !status.issuance?.invoice && status.canExport && state === 'matched' && (
            <p className="text-sm">
              Compare the saved figures with editable quantities and prices. Excel changes stay on
              this device.
            </p>
          )}
          <ExperienceDetails title="Document evidence and local checks">
            <div className="space-y-2 text-sm">
              <p>Payload · {status.payload}</p>
              <p>
                Commercial policy {record.commercialVersion} · Tax policy {record.taxVersion} ·
                Party evidence {record.partyVersion}
              </p>
              <p>Approval deadline {at(record.approvedUntil)}</p>
              {record.lines.map((l) => (
                <p key={l.line}>
                  Line {l.line} · {l.quantity} {l.unit} × {l.factor} = {l.base} {l.baseUnit}
                </p>
              ))}
              <ol>
                {history.map((h, i) => (
                  <li key={i}>
                    {at(h.at)} · {h.state} {h.receipt}
                  </li>
                ))}
              </ol>
            </div>
          </ExperienceDetails>
        </>
      )}
    </section>
  );
}
