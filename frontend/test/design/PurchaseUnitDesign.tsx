import { useState } from 'react';
import { COMMON_UNITS, previewPurchaseQuantity, resolvePurchaseUnit } from '@ims/shared';
import { Card, PageHeader } from '../../src/components/Card';
import { StatusBadge } from '../../src/components/StatusBadge';

// Design review only. No application session, network requests or storage.
const sample = {
  baseUnit: 'PCS',
  isActive: true,
  trackSerial: false,
  unitConversions: [
    { unit: 'BOX', baseQuantity: '24' },
    { unit: 'CARTON', baseQuantity: '144' },
    { unit: 'BAG', baseQuantity: '4', isActive: false },
  ],
};
const choices = [sample.baseUnit, ...sample.unitConversions.map((row) => row.unit)].flatMap(
  (unit) => {
    const choice = resolvePurchaseUnit(sample, unit);
    if (!choice.ok) return [];
    const label = COMMON_UNITS.find(([code]) => code === unit)?.[1] ?? unit;
    return [{ ...choice, label }];
  },
);

export function PurchaseUnitDesign() {
  const [query, setQuery] = useState('');
  const [unit, setUnit] = useState(sample.baseUnit);
  const [amount, setAmount] = useState('1');
  const options = choices.filter((row) =>
    (row.unit + ' ' + row.label).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const preview = previewPurchaseQuantity(sample, amount, unit);
  return (
    <>
      <header className="bg-navy-900 text-white">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="flex items-center gap-3 font-semibold">
            <span aria-hidden="true" className="rounded-lg bg-blue-600 p-2 text-sm">
              IM
            </span>{' '}
            Inventory inc
          </div>
          <span className="text-sm text-navy-200">Design preview · Fictional item</span>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-5 py-7 text-sm text-slate-700">
        <PageHeader
          title="How do you buy this item?"
          description="Try different packs for the same item. Nothing is saved and stock stays unchanged."
        />
        <Card
          title="Brass cabinet handles"
          actions={<StatusBadge tone="neutral">Stock unit · PCS</StatusBadge>}
        >
          <div className="grid gap-6 md:grid-cols-2">
            <section>
              <label className="block font-medium">
                Search available units
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Code or name"
                  className="mt-2 block w-full rounded-lg border border-slate-300 p-3 focus-visible:ring-2"
                />
              </label>
              <fieldset className="mt-5 space-y-2">
                <legend className="mb-2 font-semibold text-navy-900">
                  Preferred purchase unit
                </legend>
                {options.map((row) => (
                  <label
                    key={row.unit}
                    className={
                      'flex cursor-pointer items-center gap-3 rounded-lg border p-3 ' +
                      (unit === row.unit ? 'border-blue-600 bg-blue-50' : 'border-slate-200')
                    }
                  >
                    <input
                      type="radio"
                      name="unit"
                      value={row.unit}
                      checked={unit === row.unit}
                      onChange={() => setUnit(row.unit)}
                      className="size-4"
                    />
                    <span>
                      <strong className="block text-navy-900">
                        {row.label} · {row.unit}
                      </strong>
                      {row.unit === sample.baseUnit
                        ? 'Use stock unit by default'
                        : '1 ' + row.unit + ' = ' + row.factor + ' PCS'}
                    </span>
                  </label>
                ))}
                {!options.length && (
                  <p role="status">
                    No matching unit for this item.{' '}
                    <button className="text-blue-700 underline" onClick={() => setQuery('')}>
                      Show all units
                    </button>
                  </p>
                )}
              </fieldset>
            </section>
            <section className="min-w-0 rounded-lg bg-slate-50 p-4 [overflow-wrap:anywhere]">
              <h2 className="font-semibold text-navy-900">Check a quantity</h2>
              <label className="mt-4 block">
                Quantity in {unit}
                <input
                  value={amount}
                  inputMode="decimal"
                  onChange={(event) => setAmount(event.target.value)}
                  aria-invalid={!preview.ok}
                  aria-describedby="result"
                  className="mt-2 block w-full rounded-lg border border-slate-300 bg-white p-3 focus-visible:ring-2"
                />
              </label>
              <div id="result" aria-live="polite" className="mt-4">
                {preview.ok ? (
                  <>
                    <p>
                      {preview.unit === sample.baseUnit
                        ? 'Purchase and stock units match.'
                        : preview.enteredQuantity +
                          ' ' +
                          preview.unit +
                          ' × ' +
                          preview.factor +
                          ' PCS per ' +
                          preview.unit}
                    </p>
                    <p className="my-2 text-2xl font-semibold text-navy-900">
                      {preview.baseQuantity} PCS
                    </p>
                    {preview.fractionalAlternate && (
                      <p className="text-amber-900">
                        This example splits a pack. Confirm whether partial packs are allowed.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-red-700">
                    {preview.reason === 'precision'
                      ? 'This result needs too many digits. Nothing was rounded.'
                      : 'Enter a positive decimal quantity, for example 2 or 0.5.'}
                  </p>
                )}
              </div>
              <button
                type="button"
                className="mt-5 rounded-lg border border-slate-300 bg-white px-4 py-2 font-medium hover:bg-slate-100"
                onClick={() => {
                  setQuery('');
                  setAmount('1');
                  setUnit(sample.baseUnit);
                }}
              >
                Reset example
              </button>
            </section>
          </div>
        </Card>
      </main>
    </>
  );
}
