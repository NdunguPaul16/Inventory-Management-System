import { useState } from 'react';
import {
  invoiceCheckResponse,
  invoiceReasons,
  kesText,
  type InvoiceCheck,
  type OrderDocument,
} from '@ims/shared';
import { ExperienceDetails } from '../../components/Experience';
import { ApiRequestError } from '../../lib/api';
import { useAuth } from '../auth/auth-context';
import { secondary } from './display';

const date = (value: string) =>
  new Date(value).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' }) + ' EAT';

function Evidence({ order, check }: { order: OrderDocument; check: InvoiceCheck }) {
  const { assessment } = order;
  const { external } = check;
  return (
    <>
      <p>
        Checked {date(check.checkedAt)} · {check.progress} by net stock issue
      </p>
      <ul className="list-disc space-y-1 pl-5">
        {check.reasons.map((reason) => (
          <li key={reason}>{invoiceReasons[reason]}</li>
        ))}
      </ul>
      <ExperienceDetails title="Compare quantities, tax and references">
        <div className="space-y-3 text-sm">
          <p>
            Original order {check.order} · {order.warehouse} · {order.draftNumber} v{order.version}
          </p>
          <p>
            Order amounts only · Tax-exclusive · {assessment.day} · Policy {assessment.version} ·
            Rounded per line
          </p>
          <ol className="divide-y divide-slate-200">
            {check.lines.map((line, i) => {
              const item = order.lines[i]!;
              const tax = assessment.lines[i]!;
              const unit = item.baseUnit;
              return (
                <li key={i} className="py-2">
                  <strong>
                    {i + 1}. {item.name} · {item.sku}
                  </strong>
                  <p>
                    Ordered {item.quantity} {item.unit} × {item.factor} = {item.baseQuantity} {unit}
                  </p>
                  <p>
                    Net issued {line.issued} {unit} · Corrected {line.corrected} {unit}
                  </p>
                  <p>
                    Handed over {line.handedOver} {unit} · Still to issue {line.outstanding} {unit}
                  </p>
                  <p>
                    {tax.treatment.classification}{' '}
                    {tax.treatment.rateBps !== null && kesText(tax.treatment.rateBps) + '%'} · KES{' '}
                    {kesText(tax.netCents)} net + {kesText(tax.taxCents)} tax ={' '}
                    {kesText(tax.grossCents)}
                  </p>
                </li>
              );
            })}
          </ol>
          {check.deliveries.map((d) => (
            <p key={d.number}>
              {d.number} · Posted {date(d.postedAt)} ·{' '}
              {d.handedOverAt ? 'Handover ' + date(d.handedOverAt) : 'No verified handover'}
            </p>
          ))}
          {external && (
            <div>
              <p>Prior claims to reconcile · {external.claims}</p>
              {external.firstInvoiceAt && (
                <p>First recorded invoice · {date(external.firstInvoiceAt)}</p>
              )}
              {external.firstPaymentAt && (
                <p>First recorded payment · {date(external.firstPaymentAt)}</p>
              )}
            </div>
          )}
        </div>
      </ExperienceDetails>
    </>
  );
}

export function InvoiceCheckPanel({
  order,
  path,
  refreshOrder,
}: {
  order: OrderDocument;
  path: string;
  refreshOrder: () => void;
}) {
  const { authorizedRequest } = useAuth();
  const [check, setCheck] = useState<InvoiceCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run() {
    setBusy(true);
    setCheck(null);
    setError('');
    try {
      const { data } = await authorizedRequest(path, invoiceCheckResponse);
      if (data.order !== order.number || data.lines.length !== order.lines.length)
        throw Error('Evidence mismatch');
      setCheck(data);
    } catch (e) {
      if (e instanceof ApiRequestError && [401, 403, 404].includes(e.status)) {
        setError('Check your account and warehouse access before trying again.');
        refreshOrder();
      } else
        setError(
          e instanceof ApiRequestError && e.status === 409
            ? 'Order evidence does not match. Ask a reviewer to reconcile the original records.'
            : 'Could not verify this order. Check your connection and retry.',
        );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      aria-label="Invoice review"
      className="space-y-3 rounded-lg border border-slate-200 p-3 [overflow-wrap:anywhere] print:hidden"
    >
      <h3 className="font-semibold">Invoice review</h3>
      <p>Check for missing records and earlier tax events. This trial cannot issue invoices.</p>
      <button className={secondary} type="button" disabled={busy} onClick={() => void run()}>
        Check invoice evidence
      </button>
      <div role="status" className="font-semibold text-amber-900">
        {busy ? 'Checking records…' : check ? 'On hold · Review required' : ''}
      </div>
      {error && <p role="alert">{error}</p>}
      {check && <Evidence order={order} check={check} />}
    </section>
  );
}
