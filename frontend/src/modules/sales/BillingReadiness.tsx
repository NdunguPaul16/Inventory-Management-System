import { billingTasks, kesText, type BillingResult, type BillingRow } from '@ims/shared';
import { ExperienceDetails } from '../../components/Experience';
import { primary } from './display';

const at = (value: string) =>
  new Date(value).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' }) + ' EAT';

export function BillingSummary({ report }: { report: BillingResult }) {
  const s = report.summary;
  return (
    <section aria-label="Billing readiness summary" className="space-y-2">
      <p role="status" className="text-sm">
        {report.total} orders with posted deliveries · Checked {at(report.checkedAt)}
      </p>
      <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {(
          [
            ['Ready for draft', s.ready],
            ['Pending review', s.pending],
            ['On hold', s.blocked],
            ['Fully allocated', s.full],
          ] as const
        ).map(([name, value]) => (
          <div key={name} className="rounded-xl bg-slate-100 p-3">
            <dt className="text-sm">{name}</dt>
            <dd className="text-xl font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm">
        Potential gross for new drafts · <strong>KES {kesText(s.readyGrossCents)}</strong> ·
        Excludes held and pending orders. Tasks can overlap.
      </p>
    </section>
  );
}

function Order({ item, open }: { item: BillingRow; open: () => void }) {
  const { customer, lines, flags, warnings, drafts, deliveries } = item;
  return (
    <li className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">
            {customer.name} · {item.order}
          </h3>
          <p className="text-sm">
            {item.warehouse} · {item.progress}
          </p>
        </div>
        {flags.includes('ready') && (
          <strong>Potential gross · KES {kesText(item.potential.grossCents)}</strong>
        )}
      </div>
      <div className="flex flex-wrap gap-2 text-sm">
        {flags.map((f) => (
          <span
            key={f}
            className={
              'rounded-lg px-2 py-1 font-medium ' +
              (f === 'ready'
                ? 'bg-green-50 text-green-900'
                : f === 'blocked' || f === 'expired'
                  ? 'bg-amber-50 text-amber-950'
                  : 'bg-slate-100 text-slate-800')
            }
          >
            {billingTasks[f]}
          </span>
        ))}
      </div>
      {warnings.length > 0 && (
        <ul className="list-disc rounded-lg bg-amber-50 py-2 pl-7 pr-3 text-sm text-amber-950">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {flags.includes('pending') && (
        <p className="text-sm">
          A draft is waiting for an independent decision. Its quantities are already included below.
        </p>
      )}
      {flags.includes('full') && (
        <p className="text-sm">
          All verified handovers are allocated. A private draft does not issue an invoice.
        </p>
      )}
      <ul className="divide-y divide-slate-100">
        {lines.map((l) => (
          <li key={l.line} className="py-2 text-sm">
            <div className="flex flex-wrap justify-between gap-1">
              <span>
                {l.line}. {l.name} · {l.sku}
              </span>
              <strong>
                Unallocated · {l.unclaimed.base} {l.baseUnit}
              </strong>
            </div>
            <p>
              Net delivered {l.issued} · Handed over {l.handedOver} · Allocated {l.allocated}{' '}
              {l.baseUnit}
              {l.pending !== '0' && ' (including ' + l.pending + ' pending)'}
            </p>
            {l.corrected !== '0' && (
              <p>
                Already deducted by correction · {l.corrected} {l.baseUnit}
              </p>
            )}
            {l.returned !== '0' && (
              <p>
                Received back · {l.returned} {l.baseUnit} · Settlement requires separate review.
              </p>
            )}
          </li>
        ))}
      </ul>
      <button className={primary} onClick={open}>
        {item.next}
        <span className="sr-only"> · {item.order}</span>
      </button>
      <ExperienceDetails title="Handovers, allocations and original terms">
        <div className="space-y-2 text-sm">
          <p>
            {customer.customerNo} · Confirmed {at(item.confirmedAt)} · Tax schedule v
            {item.taxVersion} on {item.taxDay}
          </p>
          {deliveries.map((d) => (
            <p key={d.number}>
              {d.number} · Posted {at(d.postedAt)} ·{' '}
              {d.handedOverAt ? 'Handed over ' + at(d.handedOverAt) : 'No verified handover'}
            </p>
          ))}
          {drafts.length === 0 ? (
            <p>No prior private draft.</p>
          ) : (
            drafts.map((d) => (
              <p key={d.reference}>
                {d.reference} · Revision {d.revision} · {d.status}
                {d.expiresAt && ' · Review ends ' + at(d.expiresAt)}
              </p>
            ))
          )}
          {lines.map((l) => (
            <div key={l.line}>
              <p>
                Line {l.line} · Ordered {l.quantity} {l.unit} at KES {kesText(l.unitCents)} net each
                · 1 {l.unit} = {l.factor} {l.baseUnit}
              </p>
              <p>
                Handed over {l.handedOver} − active allocations {l.allocated} = {l.unclaimed.base}{' '}
                {l.baseUnit} ({l.unclaimed.quantity} {l.unit})
              </p>
              <p>
                Unallocated share · KES {kesText(l.unclaimed.netCents)} net +{' '}
                {kesText(l.unclaimed.taxCents)} tax = {kesText(l.unclaimed.grossCents)} ·{' '}
                {l.treatment.classification}{' '}
                {l.treatment.rateBps !== null && kesText(l.treatment.rateBps) + '%'}
              </p>
            </div>
          ))}
          <p>
            Amounts use original cumulative shares. Returns are shown separately and never treated
            as automatic credits.
          </p>
        </div>
      </ExperienceDetails>
    </li>
  );
}
export function BillingEntries({
  report,
  select,
}: {
  report: BillingResult;
  select: (id: string) => void;
}) {
  return (
    <ul className="space-y-3">
      {report.data.map((item) => (
        <Order key={item.id} item={item} open={() => select(item.id)} />
      ))}
    </ul>
  );
}
