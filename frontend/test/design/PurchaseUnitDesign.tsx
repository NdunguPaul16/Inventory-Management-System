import { useState } from 'react';
import { PurchaseFields } from '../../src/modules/inventory/pages/PurchaseFields';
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
export function PurchaseUnitDesign() {
  const [unit, setUnit] = useState<string | null>(null);
  const [split, setSplit] = useState(true);
  const [reset, setReset] = useState(0);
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
          <PurchaseFields
            key={reset}
            item={{ ...sample, preferredPurchaseUnit: unit, allowFractionalPacks: split }}
            onUnit={setUnit}
            onSplit={setSplit}
          />
          <button
            type="button"
            onClick={() => {
              setReset(reset + 1);
              setUnit(null);
              setSplit(true);
            }}
            className="mt-4 rounded-lg border border-slate-300 bg-white px-4 py-2 font-medium hover:bg-slate-100"
          >
            Reset example
          </button>
        </Card>
      </main>
    </>
  );
}
