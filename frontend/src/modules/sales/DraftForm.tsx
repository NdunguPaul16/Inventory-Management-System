import { useQueries } from '@tanstack/react-query';
import {
  decisionResult,
  pricingRights,
  type PriceDecision,
  type PricingEvidence,
} from '@ims/shared';
import { Suggestion } from './Suggestion';
import { useState, type FormEvent } from 'react';
import {
  customerPage,
  kesText,
  priceChanged,
  priceSaleLine,
  saleUnits,
  saleOptions,
  saleResult,
  sumLineCents,
  type SaleLine,
  type SaleCustomer,
  type SaleItem,
  type SaleSnapshot,
} from '@ims/shared';
import { Card } from '../../components/Card';
import { useAuth } from '../auth/auth-context';
import { field, secondary, primary, problem } from './display';
import { DraftPicker } from './DraftPicker';

function needsReview(
  price: PriceDecision | undefined,
  prior: PricingEvidence | undefined,
  editing: boolean,
) {
  if (!price) return false;
  return (
    price.warnings.some((w) => w !== 'missing') ||
    (editing &&
      (!prior ||
        prior.definitionId !== price.definitionId ||
        prior.version !== price.version ||
        prior.originalCents !== price.originalCents ||
        prior.listName !== price.listName))
  );
}
interface Entry {
  touched?: boolean;
  accepted?: string | undefined;
  overrideReason?: string;
  savedPrice?: PricingEvidence | undefined;
  key: string;
  item: SaleItem;
  unit: string;
  quantity: string;
  unitPrice: string;
}
function restored(row: SaleLine, savedPrice?: PricingEvidence): Entry {
  const { sku, name, baseUnit, trackSerial, trackBatch } = row;
  return {
    key: crypto.randomUUID(),
    savedPrice,
    touched: true,
    item: {
      id: row.itemId,
      sku,
      name,
      baseUnit,
      trackSerial,
      trackBatch,
      updatedAt: row.itemUpdatedAt,
      isActive: true,
      unitConversions: row.unit === baseUnit ? [] : [{ unit: row.unit, baseQuantity: row.factor }],
    },
    unit: row.unit,
    quantity: row.quantity,
    unitPrice: kesText(row.unitCents),
  };
}
function input(row: Entry) {
  return {
    itemId: row.item.id,
    itemUpdatedAt: row.item.updatedAt,
    quantity: row.quantity,
    unit: row.unit,
    unitPrice: row.unitPrice,
  };
}
function preview(row: Entry) {
  if (!row.quantity.trim() || !row.unitPrice.trim())
    return { error: 'Enter both quantity and price.' } as const;
  try {
    return { line: priceSaleLine(row.item, input(row)) } as const;
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Check the line.' } as const;
  }
}
export function DraftForm({
  original,
  cancel,
  saved,
}: {
  original: SaleSnapshot | null;
  cancel: () => void;
  saved: (draft: SaleSnapshot) => void;
}) {
  const { user, authorizedRequest } = useAuth();
  const [customer, setCustomer] = useState<SaleCustomer | null>(original?.customer ?? null);
  const [rows, setRows] = useState<Entry[]>(
    () => original?.lines.map((l, i) => restored(l, original.pricing?.[i])) ?? [],
  );
  const [picker, setPicker] = useState<string | null>(original ? null : 'customer');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const enabled = !!customer && !!user?.permissions.includes(pricingRights.resolve);
  const canOverride = user?.permissions.includes(pricingRights.override);
  const keyOf = (row: Entry) => row.item.id + '/' + row.unit;
  const unique = Array.from(new Map(rows.map((row) => [keyOf(row), row])).values());
  const lookups = useQueries({
    queries: enabled
      ? unique.map((row) => ({
          queryKey: [
            'sellingPrice',
            user?.id,
            customer?.id,
            row.item.id,
            row.item.updatedAt,
            row.unit,
          ],
          queryFn: async ({ signal }: { signal: AbortSignal }) =>
            (
              await authorizedRequest('/sales/pricing/resolve', decisionResult, {
                method: 'POST',
                signal,
                body: {
                  customerId: customer?.id,
                  itemId: row.item.id,
                  unit: row.unit,
                  currency: 'KES',
                },
              })
            ).data,
          retry: false,
          gcTime: 0,
          refetchOnWindowFocus: false,
        }))
      : [],
  });
  const checks = rows.map((row) => lookups[unique.findIndex((r) => keyOf(r) === keyOf(row))]);
  const choices = checks.map((q): PriceDecision | undefined =>
    q?.isSuccess && !q.isFetching ? q.data : undefined,
  );
  const effective = rows.map((row, i) => {
    const price = choices[i]?.originalCents;
    return !row.touched && price ? { ...row, unitPrice: kesText(price) } : row;
  });
  const previews = effective.map(preview);
  const overrides = previews.map(
    (p, i) =>
      !!p.line && !!choices[i]?.originalCents && p.line.unitCents !== choices[i]?.originalCents,
  );
  const pending = effective.map(
    (row, i) =>
      enabled &&
      needsReview(choices[i], row.savedPrice, !!original) &&
      row.accepted !== choices[i]?.token,
  );
  const lines = previews.flatMap((p) => (p.line ? [p.line] : []));
  const needsReason = !!original && priceChanged(original.lines, lines);
  let total: number | undefined;
  let warning = '';
  if (lines.length === rows.length && lines.length) {
    try {
      total = sumLineCents(lines);
    } catch {
      warning = 'The total exceeds the supported amount.';
    }
  }
  function change(key: string, values: Partial<Entry>) {
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...values } : r)));
    setError('');
  }
  function pickItem(item: SaleItem) {
    const unit = saleUnits(item)[0]!;
    if (picker === 'new')
      setRows([...rows, { key: crypto.randomUUID(), item, unit, quantity: '1', unitPrice: '' }]);
    else if (picker)
      change(picker, {
        item,
        unit,
        unitPrice: '',
        quantity: '1',
        touched: false,
        accepted: undefined,
        overrideReason: '',
      });
    setPicker(null);
    setError('');
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy || picker) return;
    if (!customer || !rows.length || total === undefined) {
      setError('Choose a customer and complete every item, quantity and price.');
      return;
    }
    if (needsReason && !/[\p{L}\p{N}]/u.test(reason)) {
      setError('Explain the selling price change.');
      return;
    }
    if (
      enabled &&
      rows.some(
        (row, i) =>
          !choices[i] ||
          choices[i]?.source === 'conflict' ||
          pending[i] ||
          (overrides[i] && (!canOverride || !/[\p{L}\p{N}]/u.test(row.overrideReason ?? ''))),
      )
    ) {
      setError('Review each selling price and explain any authorized override.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await authorizedRequest(
        '/sales/drafts' + (original ? '/' + original.id : ''),
        saleResult,
        {
          method: original ? 'PATCH' : 'POST',
          body: {
            requestId,
            currency: 'KES',
            customerId: customer.id,
            customerVersion: customer.version,
            lines: effective.map((row, i) => ({
              ...input(row),
              ...(choices[i] && {
                review: {
                  token: choices[i].token,
                  ...(overrides[i] && { overrideReason: row.overrideReason?.trim() }),
                },
              }),
            })),
            ...(original && { version: original.version }),
            ...(needsReason && { priceReason: reason.trim() }),
          },
        },
      );
      saved(result.data);
    } catch (e) {
      setError(problem(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card
      title={
        original
          ? 'Edit ' + original.number + ' · Version ' + original.version
          : 'Create draft sale'
      }
    >
      <div className="space-y-4 text-sm [overflow-wrap:anywhere]">
        <p className="rounded-lg bg-amber-50 p-3 text-amber-950">
          Draft only. No stock reserved. Tax is unassessed. Enter KES per selling unit.
        </p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-semibold">Customer</h3>
            {customer && (
              <p>
                {customer.name} · {customer.customerNo}
              </p>
            )}
          </div>
          {picker !== 'customer' && (
            <button className={secondary} disabled={busy} onClick={() => setPicker('customer')}>
              {customer ? 'Change customer' : 'Choose customer'}
            </button>
          )}
        </div>
        {picker === 'customer' && (
          <DraftPicker<SaleCustomer>
            label="customers"
            placeholder="Name or customer number"
            fetchPage={async (q, cursor, signal) => {
              const result = await authorizedRequest('/customers/search', customerPage, {
                method: 'POST',
                body: { q, cursor, status: 'active', limit: 8 },
                signal,
              });
              return { rows: result.data.filter((c) => c.isActive), next: result.meta.nextCursor };
            }}
            describe={(c) => c.name + ' · ' + c.customerNo}
            choose={(c) => {
              setCustomer(c);
              if (c.id !== customer?.id)
                setRows(
                  rows.map((r) => ({
                    ...r,
                    accepted: undefined,
                    overrideReason: '',
                    ...(!original && { touched: false, unitPrice: '' }),
                  })),
                );
              setPicker(null);
              setError('');
            }}
            cancel={() => setPicker(null)}
          />
        )}
        <h3 className="font-semibold">Items</h3>
        {original && (
          <p className="text-slate-600">
            Saved units are shown. Choose an item again for its latest details or other selling
            units.
          </p>
        )}
        {!rows.length && (
          <p className="text-slate-600">
            Add an active stock item to enter its selling quantity and price.
          </p>
        )}
        {effective.map((row, index) => {
          const line = previews[index]!;
          return (
            <fieldset
              key={row.key}
              disabled={busy}
              className="min-w-0 space-y-3 rounded-xl border border-slate-200 p-3"
            >
              <legend className="px-1 font-semibold">
                {index + 1}. {row.item.name}
              </legend>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>{row.item.sku}</span>
                <div className="flex flex-wrap gap-2">
                  <button className={secondary} onClick={() => setPicker(row.key)}>
                    Choose item again
                  </button>
                  <button
                    className={secondary}
                    onClick={() => {
                      setRows(rows.filter((r) => r.key !== row.key));
                      setPicker(null);
                      setError('');
                    }}
                  >
                    Remove line
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label>
                  Quantity
                  <input
                    className={field}
                    required
                    inputMode="decimal"
                    maxLength={80}
                    value={row.quantity}
                    onChange={(e) => change(row.key, { quantity: e.target.value })}
                  />
                </label>
                <label>
                  Selling unit
                  <select
                    className={field}
                    value={row.unit}
                    onChange={(e) =>
                      change(row.key, {
                        unit: e.target.value,
                        unitPrice: '',
                        touched: false,
                        accepted: undefined,
                        overrideReason: '',
                      })
                    }
                  >
                    {saleUnits(row.item).map((u) => (
                      <option key={u}>{u}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Price per {row.unit} (KES)
                  <input
                    className={field}
                    required
                    inputMode="decimal"
                    maxLength={17}
                    value={row.unitPrice}
                    readOnly={
                      enabled &&
                      (!choices[index] ||
                        choices[index]?.source === 'conflict' ||
                        (!!choices[index]?.originalCents && !canOverride))
                    }
                    onChange={(e) => change(row.key, { unitPrice: e.target.value, touched: true })}
                  />
                </label>
              </div>
              {enabled && (
                <Suggestion
                  price={choices[index]}
                  failed={!!checks[index]?.isError}
                  refresh={() => void checks[index]?.refetch()}
                  review={!!pending[index]}
                  overridden={!!overrides[index]}
                  canOverride={!!canOverride}
                  reason={row.overrideReason ?? ''}
                  setReason={(value) => change(row.key, { overrideReason: value })}
                  accept={(usePrice) =>
                    change(row.key, {
                      accepted: choices[index]?.token,
                      ...(usePrice && {
                        unitPrice: kesText(choices[index]!.originalCents!),
                        touched: true,
                        overrideReason: '',
                      }),
                    })
                  }
                />
              )}
              {line.line ? (
                <div className="flex flex-wrap justify-between gap-2">
                  <span>
                    {line.line.baseQuantity} {line.line.baseUnit} in stock units
                    {line.line.unit !== line.line.baseUnit
                      ? ' · 1 ' +
                        line.line.unit +
                        ' = ' +
                        line.line.factor +
                        ' ' +
                        line.line.baseUnit
                      : ''}
                  </span>
                  <strong>Line total · KES {kesText(line.line.totalCents)}</strong>
                </div>
              ) : (
                <p className="text-amber-900" aria-live="polite">
                  {line.error}
                </p>
              )}
            </fieldset>
          );
        })}
        {picker && picker !== 'customer' ? (
          <DraftPicker<SaleItem>
            key={picker}
            label="items"
            placeholder="SKU or item name"
            fetchPage={async (q, cursor, signal) => {
              const r = await authorizedRequest('/sales/drafts/items', saleOptions, {
                method: 'POST',
                body: { q, cursor, limit: 8 },
                signal,
              });
              return { rows: r.data, next: r.meta.next };
            }}
            describe={(item) => item.sku + ' · ' + item.name + ' · ' + item.baseUnit}
            choose={pickItem}
            cancel={() => setPicker(null)}
          />
        ) : (
          <button
            disabled={busy || !!picker || rows.length >= 100}
            className={secondary}
            onClick={() => setPicker('new')}
          >
            Add item
          </button>
        )}
        <form onSubmit={save} className="space-y-4">
          {needsReason && (
            <label className="block font-medium">
              Reason for price change
              <input
                required
                disabled={busy}
                maxLength={240}
                className={field}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          )}
          <div
            className="flex flex-wrap justify-between gap-3 border-t pt-4 text-lg font-semibold"
            aria-live="polite"
          >
            <span>Draft total</span>
            <span>{total === undefined ? 'Incomplete' : 'KES ' + kesText(total)}</span>
          </div>
          {(warning || error) && (
            <p role="alert" className="text-red-700">
              {warning || error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button className={primary} disabled={busy || !!picker}>
              {busy ? 'Saving…' : 'Save draft'}
            </button>
            <button type="button" className={secondary} disabled={busy} onClick={cancel}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    </Card>
  );
}
