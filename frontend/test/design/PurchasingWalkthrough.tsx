import { useState } from 'react';
import { Card, PageHeader } from '../../src/components/Card';
import { StatusBadge } from '../../src/components/StatusBadge';

// Fixed illustrations of the proposed handoffs. No business commands or application data.
const examples = [
  {
    label: 'Quote',
    role: 'Buyer',
    title: 'Check what a box contains',
    detail:
      'The supplier quotes KES 500.00 per box. Each box holds 24 handles. Three boxes give 72 pieces for the main warehouse.',
    next: 'Submit the exact pack, price and destination for independent review.',
    hold: 'The supplier changed the pack size. Confirm the new conversion and recalculate before submitting.',
    counted: 0,
    posted: 0,
  },
  {
    label: 'Review',
    role: 'Independent approver',
    title: 'Review the submitted terms',
    detail:
      'Compare the agreed quote with this revision. Approval commits to the terms. It does not add stock or send a supplier message.',
    next: 'The buyer records the supplier confirmation separately. A rejection returns the terms for revision with a reason.',
    hold: 'The reviewer helped prepare this revision. Choose a different authorized reviewer, even if the first person has changed roles.',
    counted: 0,
    posted: 0,
  },
  {
    label: 'Delivery',
    role: 'Warehouse receiver',
    title: 'Count the first delivery',
    detail:
      'One box has arrived. The receiver counts 24 good pieces. The remaining two boxes are still due. A count alone cannot increase available stock.',
    next: 'Pass this count to a different authorized person for posting.',
    hold: 'The delivery contains damaged goods. Set the disputed pieces aside and resolve the difference before posting.',
    counted: 24,
    posted: 0,
  },
  {
    label: 'Stock',
    role: 'Independent stock poster',
    title: 'Verify the first 24 pieces',
    detail:
      'The first accepted box is worth KES 480.00. Only a verified receipt would create stock and a FIFO cost layer. Two boxes worth KES 960.00 remain due.',
    next: 'Repeat the count and independent check when the other two boxes arrive.',
    hold: 'The delivery reference has already been posted. Check the original receipt and do not add stock twice.',
    counted: 24,
    posted: 24,
  },
  {
    label: 'Invoice',
    role: 'Accounts reviewer',
    title: 'Match the final invoice',
    detail:
      'Both remaining boxes have now been counted and posted separately from the first. Match the agreed terms, all 72 pieces and the supplier invoice. This step never pays the supplier.',
    next: 'Record any difference for review. Settlement requires separate authorization.',
    hold: 'A return is requested. Link the original receipt and its recorded cost before agreeing a credit. Leave the original history intact.',
    counted: 72,
    posted: 72,
  },
];

export function PurchasingWalkthrough() {
  const [index, select] = useState(0);
  const example = examples[index]!;
  return (
    <>
      <header className="bg-navy-900 text-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-5 py-4">
          <strong>Inventory inc</strong>
          <span className="text-sm text-navy-200">Design review · Fictional example</span>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-5">
        <PageHeader
          title="From three boxes to 72 pieces"
          description="Explore who checks each step. Nothing is saved, sent or posted."
        />
        <nav className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-5" aria-label="Example steps">
          {examples.map(({ label }, i) => (
            <button
              key={label}
              type="button"
              aria-current={i === index ? 'step' : undefined}
              onClick={() => select(i)}
              className={
                'rounded-lg px-3 py-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ' +
                (i === index
                  ? 'bg-blue-700 text-white'
                  : 'bg-white text-navy-900 ring-1 ring-slate-200 hover:bg-blue-50')
              }
            >
              {i + 1}. {label}
            </button>
          ))}
        </nav>
        <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
          <section aria-label="Selected example" aria-live="polite" aria-atomic="true">
            <Card
              title={example.title}
              actions={<StatusBadge tone="neutral">{example.role}</StatusBadge>}
            >
              <p className="text-sm leading-6 text-slate-700">{example.detail}</p>
              <dl className="my-5 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 px-3 py-4 text-center">
                {(
                  [
                    ['Ordered', 72],
                    ['Counted', example.counted],
                    ['Posted', example.posted],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-xs text-slate-600">{label}</dt>
                    <dd className="mt-1 font-semibold tabular-nums text-navy-900 sm:text-lg">
                      {value} PCS
                    </dd>
                  </div>
                ))}
              </dl>
              <h3 className="text-sm font-semibold">What happens next?</h3>
              <p className="mt-1 text-sm leading-6 text-slate-700">{example.next}</p>
              <div className="mt-5 rounded-lg bg-amber-50 p-4 text-sm leading-6 text-amber-950">
                <h3 className="font-semibold">When to stop</h3>
                <p>{example.hold}</p>
              </div>
            </Card>
          </section>
          <Card title="Sample Hardware Co">
            <p className="font-medium">Cabinet handles</p>
            <p className="mt-1 text-sm text-slate-600">3 BOX × 24 PCS · Main warehouse</p>
            <dl className="mt-4 space-y-3 text-sm">
              {[
                ['3 boxes × 500.00', '1,500.00'],
                ['Discount (5%)', '−75.00'],
                ['Freight', '15.00'],
                ['Stock cost', '1,440.00'],
                ['Recoverable tax', '120.00'],
                ['Supplier invoice', '1,560.00'],
              ].map(([name, amount]) => (
                <div
                  className={
                    'flex flex-wrap justify-between gap-2 ' +
                    (name === 'Stock cost' || name === 'Supplier invoice'
                      ? 'border-t border-slate-200 pt-3 font-semibold'
                      : '')
                  }
                  key={name}
                >
                  <dt>{name}</dt>
                  <dd className="tabular-nums">{amount}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-4 text-xs leading-5 text-slate-600">
              All amounts in KES. The tax amount is supplied for this example. No tax rate is
              assumed.
            </p>
          </Card>
        </div>
      </main>
    </>
  );
}
