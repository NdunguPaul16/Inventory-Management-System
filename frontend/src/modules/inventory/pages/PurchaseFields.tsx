import { useId, useState } from 'react';
import {
  COMMON_UNITS,
  previewConfiguredPurchase,
  purchasePreferenceIssue,
  resolvePurchaseUnit,
  type PurchaseUnitSource,
} from '@ims/shared';

export type PurchaseFieldsValue = PurchaseUnitSource & {
  preferredPurchaseUnit: string | null;
  allowFractionalPacks: boolean;
};

export function PurchaseFields({
  item,
  onUnit,
  onSplit,
  needsConfirmation = false,
  disabled = false,
}: {
  item: PurchaseFieldsValue;
  onUnit: (code: string | null) => void;
  onSplit: (value: boolean) => void;
  needsConfirmation?: boolean;
  disabled?: boolean;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [amount, setAmount] = useState('1');
  const { preferredPurchaseUnit: preferred, allowFractionalPacks: split } = item;
  const unit = preferred ?? item.baseUnit.trim().toUpperCase();
  const choices = [null, ...item.unitConversions.map((row) => row.unit)].flatMap((code) => {
    const result = resolvePurchaseUnit(item, code);
    if (!result.ok || purchasePreferenceIssue(item, code)) return [];
    const label = COMMON_UNITS.find(([value]) => value === result.unit)?.[1];
    return [{ ...result, label, code: code === null ? null : result.unit }];
  });
  const matches = choices.filter(({ unit, label }) =>
    (unit + ' ' + (label ?? '')).toUpperCase().includes(query.trim().toUpperCase()),
  );
  const preview = previewConfiguredPurchase(item, amount);
  const problem = preview.ok
    ? null
    : preview.reason === 'sealed'
      ? 'This item uses whole packs. Try a whole number or allow partial packs.'
      : preview.reason === 'serial'
        ? 'Serial tracking requires a whole number of stock units.'
        : preview.reason === 'precision'
          ? 'This result needs too many digits. Nothing was rounded.'
          : preview.reason === 'amount'
            ? 'Enter a positive decimal quantity, for example 2 or 0.5.'
            : 'Check the stock unit and choose an available purchase unit.';
  if (!item.isActive)
    return (
      <p className="text-sm text-slate-600 sm:col-span-2">
        Activate this item to choose purchasing settings.
      </p>
    );
  return (
    <fieldset
      disabled={disabled}
      className="min-w-0 rounded-lg border border-slate-200 p-3 text-sm text-slate-700 [overflow-wrap:anywhere] sm:col-span-2"
    >
      <legend className="px-1 font-semibold text-navy-900">How do you buy this item?</legend>
      <p className="mb-3 text-slate-600">
        Use the stock unit or choose a pack from this item's conversions. Changing this setting
        leaves stock unchanged.
      </p>
      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        <div className="min-w-0">
          <label className="block font-medium">
            Search purchase units
            <input
              type="search"
              maxLength={80}
              autoComplete="off"
              placeholder="Code or name"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.preventDefault();
                if (e.key === 'Escape') setQuery('');
              }}
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 focus-visible:ring-2"
            />
          </label>
          <fieldset className="mt-3 min-w-0 space-y-2">
            <legend className="font-medium text-navy-900">Preferred purchase unit</legend>
            <div className="max-h-56 space-y-2 overflow-y-auto p-1">
              {matches.map((row) => {
                const chosen = row.code === preferred && !needsConfirmation;
                return (
                  <label
                    key={row.unit}
                    className={
                      'flex cursor-pointer items-center gap-3 rounded-lg border p-3 ' +
                      (chosen ? 'border-blue-600 bg-blue-50' : 'border-slate-200')
                    }
                  >
                    <input
                      type="radio"
                      name={id}
                      checked={chosen}
                      value={row.unit}
                      onChange={() => onUnit(row.code)}
                      className="size-4 shrink-0"
                    />
                    <span>
                      <strong className="block text-navy-900">
                        {row.label ? row.label + ' · ' : ''}
                        {row.unit}
                      </strong>
                      {row.code === null
                        ? 'Follow the stock unit'
                        : row.factor + ' ' + row.baseUnit + ' per ' + row.unit}
                    </span>
                  </label>
                );
              })}
              {!matches.length && (
                <p role="status">
                  No matching unit for this item.{' '}
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      className="text-blue-700 underline"
                    >
                      Show all units
                    </button>
                  )}
                </p>
              )}
            </div>
          </fieldset>
          <label className="mt-3 flex items-center gap-2 font-medium">
            <input
              type="checkbox"
              className="size-4"
              checked={split}
              onChange={(e) => onSplit(e.target.checked)}
            />
            Allow partial packs
          </label>
          <p className="mt-1 text-xs text-slate-600">
            Applies to all alternate packs for this item. Serial numbers still require whole stock
            units.
          </p>
        </div>
        <div className="min-w-0 self-start rounded-lg bg-slate-50 p-4">
          <h4 className="font-semibold text-navy-900">Check a quantity</h4>
          {preferred !== null &&
            (needsConfirmation || purchasePreferenceIssue(item, preferred)) && (
              <div className="mt-2 text-amber-900" role="alert">
                The preferred pack ({preferred}) changed or is unavailable. Select a unit again or{' '}
                <button
                  type="button"
                  className="text-blue-700 underline"
                  onClick={() => {
                    onUnit(null);
                    setQuery('');
                  }}
                >
                  use the stock unit
                </button>
                .
              </div>
            )}
          <label className="mt-3 block">
            Quantity in {unit}
            <input
              value={amount}
              inputMode="decimal"
              maxLength={80}
              onChange={(e) => setAmount(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.preventDefault();
              }}
              aria-invalid={!preview.ok}
              aria-describedby={id}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 focus-visible:ring-2"
            />
          </label>
          <div id={id} aria-live="polite" className="mt-3">
            {preview.ok ? (
              <>
                <p>
                  {preview.enteredQuantity} {preview.unit} × {preview.factor} {preview.baseUnit} per{' '}
                  {preview.unit}
                </p>
                <p className="my-2 text-xl font-semibold text-navy-900">
                  {preview.baseQuantity} {preview.baseUnit}
                </p>
                {preview.fractionalAlternate && (
                  <p className="text-amber-900">This example splits a pack.</p>
                )}
              </>
            ) : (
              <p className="text-red-700">{problem}</p>
            )}
          </div>
          <p className="mt-3 text-xs text-slate-600">Preview only. This quantity is never saved.</p>
        </div>
      </div>
    </fieldset>
  );
}
