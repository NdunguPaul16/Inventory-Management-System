import { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  documentWarning,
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
function Sheet({ doc }: { doc: CommercialDocument }) {
  return (
    <table className="commercial-sheet w-full table-fixed text-left text-sm [overflow-wrap:anywhere]">
      <thead>
        <tr>
          <th className="border-y-2 border-amber-700 bg-amber-50 p-3 text-base text-amber-950">
            {documentWarning} · {doc.reference}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td className="space-y-1 py-3">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-1 border-b border-slate-300 pb-2">
              <strong className="text-lg text-slate-900">Inventory inc</strong>
              <span className="font-semibold">Commercial invoice simulation</span>
            </div>
            <p>
              Generated {at(doc.generatedAt)} · Supply {at(doc.suppliedAt)}
            </p>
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
              Independent review {at(doc.reviewedAt)} · {doc.preparation}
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
export function PrintSimulation({ doc, close }: { doc: CommercialDocument; close: () => void }) {
  return createPortal(
    <PrintCopy close={close}>
      <style>{`@media print {
        @page {size: A4 portrait; margin: 14mm 14mm 19mm;
          @bottom-left {content: "NOT ISSUED — SIMULATION ONLY";font: bold 9pt sans-serif;}
          @bottom-right {content: "Page " counter(page) " of " counter(pages);font: 9pt sans-serif;}
        }
        .commercial-sheet {font:10pt/1.4 Arial,sans-serif;color:#11213e;width:100%;border-collapse:collapse}
        .commercial-sheet thead {display:table-header-group;break-inside:avoid}
        .commercial-sheet th {border:1.5pt solid #11213e;color:#11213e;padding:9pt}
        .commercial-sheet tr {break-inside:avoid}
        .commercial-sheet td {padding:7pt 0}
      }`}</style>
      <Sheet doc={doc} />
    </PrintCopy>,
    document.body,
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
      {hold && <p role="alert">{holdText[hold]}</p>}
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
          <Sheet doc={record} />
          {state && (
            <p role="status" className="rounded-lg bg-slate-100 p-3">
              {outcomes[state]}
            </p>
          )}
          {!hold && (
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
          {!hold && status.canPrint && (
            <p className="text-sm">
              Use A4 portrait and turn off browser headers and footers. Choose Save as PDF for a
              digital copy.
            </p>
          )}
          {!hold && status.canExport && state === 'matched' && (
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
