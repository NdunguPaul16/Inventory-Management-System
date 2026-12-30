import type { ReceiptPlan } from '@ims/shared';
import { kes } from '../reports/metrics';
export function describe(p: ReceiptPlan) {
  if (p.kind === 'reverse') return 'Reverse ' + p.source + ' · ' + p.reason;
  const title =
    p.kind === 'receipt'
      ? p.method +
        ' · ' +
        kes(p.amountCents) +
        ' · ' +
        p.paymentDay +
        ' · Reference ' +
        p.reference +
        ' · Evidence ' +
        p.evidence +
        (p.corrects ? ' · Replaces ' + p.corrects : '')
      : 'Allocate ' + p.source;
  return (
    title +
    ' · ' +
    (p.splits.map((l) => l.invoice + ' ' + kes(l.cents)).join(', ') || 'Keep as advance')
  );
}
