import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  z,
  poSupplier,
  poSite,
  poItem,
  poDraft,
  priceOrderLine,
  sumOrder,
  kesText,
  resolvePurchaseUnit,
  purchasePreferenceIssue,
  type PurchaseOrder,
  type POItem,
  type PODraft,
  type POLineInput,
  type POLine,
} from '@ims/shared';
import { useAuth } from '../auth/auth-context';
import { Card } from '../../components/Card';
import { ordersPath } from './access';

export const primary =
  'min-h-11 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50';
export const button =
  'min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-navy-900 hover:bg-blue-50 disabled:opacity-50';
export const field =
  'mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base font-normal text-slate-900 focus-visible:ring-2 focus-visible:ring-blue-600';
type Named = { id: string; name: string; code?: string; sku?: string };
function Picker<T extends Named>({
  label,
  kind,
  schema,
  onPick,
}: {
  label: string;
  kind: string;
  schema: z.ZodType<T>;
  onPick: (item: T) => void;
}) {
  const [q, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const { authorizedRequest, user } = useAuth();
  const result = useQuery({
    queryKey: ['po-choice', user?.id, kind, q],
    enabled: open,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      (
        await authorizedRequest(
          ordersPath + '/choices?' + new URLSearchParams({ kind, q }),
          z.object({ data: z.array(schema) }),
          { signal },
        )
      ).data,
  });
  return (
    <div className="min-w-0">
      <label className="block text-sm font-medium">
        {label}
        <input
          className={field}
          type="search"
          autoComplete="off"
          maxLength={100}
          placeholder="Search by name or code"
          value={q}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.preventDefault();
            if (e.key === 'Escape') setOpen(false);
          }}
        />
      </label>
      {open && (
        <div className="mt-1 rounded-lg border border-slate-200 bg-white p-2 text-sm">
          {result.isPending ? (
            <p role="status">Searching…</p>
          ) : result.isError ? (
            <button type="button" className={button} onClick={() => void result.refetch()}>
              Search failed. Retry
            </button>
          ) : !result.data.length ? (
            <p role="status">No eligible matches. Try another name.</p>
          ) : (
            <ul className="max-h-56 overflow-y-auto">
              {result.data.map((v) => (
                <li key={v.id}>
                  <button
                    type="button"
                    className="min-h-11 w-full rounded px-2 text-left hover:bg-blue-50 focus:bg-blue-50"
                    onClick={() => {
                      onPick(v);
                      setQuery('');
                      setOpen(false);
                    }}
                  >
                    {v.sku ?? v.code} {v.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            className="p-2 font-medium text-blue-700"
            onClick={() => setOpen(false)}
          >
            Close results
          </button>
        </div>
      )}
    </div>
  );
}
type Entry = { item: POItem; input: POLineInput };
function restore(line: POLine): Entry {
  const { itemId, itemUpdatedAt, unit, unitPrice, quantity, tax, discount } = line;
  return {
    input: { itemId, itemUpdatedAt, unit, unitPrice, quantity, tax, discount },
    item: {
      id: itemId,
      updatedAt: itemUpdatedAt,
      sku: line.sku,
      name: line.name,
      baseUnit: line.baseUnit,
      isActive: true,
      trackSerial: line.trackSerial,
      trackBatch: line.trackBatch,
      preferredPurchaseUnit: null,
      allowFractionalPacks: line.allowFractionalPacks,
      unitConversions: unit === line.baseUnit ? [] : [{ unit, baseQuantity: line.factor }],
    },
  };
}
function entry(item: POItem): Entry {
  return {
    item,
    input: {
      itemId: item.id,
      itemUpdatedAt: item.updatedAt,
      unit: item.preferredPurchaseUnit ?? item.baseUnit,
      quantity: '1',
      unitPrice: '',
      discount: '0',
      tax: '0',
    },
  };
}
function calculate({ item, input }: Entry) {
  try {
    return priceOrderLine(item, input);
  } catch (error) {
    return (error as Error).message;
  }
}
export function OrderEditor({
  order,
  onSave,
  cancel,
  busy,
}: {
  order?: PurchaseOrder;
  onSave: (draft: PODraft) => void;
  cancel: () => void;
  busy: boolean;
}) {
  const [supplier, setSupplier] = useState(order?.supplier);
  const [warehouse, setWarehouse] = useState(order?.warehouse);
  const [date, setDate] = useState(order?.expectedDate ?? '');
  const [lines, setLines] = useState<Entry[]>(() => order?.lines.map(restore) ?? []);
  const [error, setError] = useState('');
  const results = lines.map(calculate);
  const valid = results.filter((l): l is POLine => typeof l !== 'string');
  let totals: ReturnType<typeof sumOrder> | undefined;
  let limit = '';
  if (valid.length && valid.length === lines.length) {
    try {
      totals = sumOrder(valid);
    } catch {
      limit = 'This order exceeds the exact amount limit.';
    }
  }
  function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!supplier || !warehouse || !date)
      return setError('Select a supplier, warehouse and expected date.');
    if (!totals) return setError(limit || 'Add at least one valid line and check the amounts.');
    const parsed = poDraft.safeParse({
      supplierId: supplier.id,
      supplierUpdatedAt: supplier.updatedAt,
      warehouseId: warehouse.id,
      warehouseUpdatedAt: warehouse.updatedAt,
      expectedDate: date,
      currency: 'KES',
      lines: lines.map((l) => l.input),
    });
    if (!parsed.success) return setError('Check the date, quantities and item details.');
    setError('');
    onSave(parsed.data);
  }
  return (
    <form onSubmit={save} aria-label="Purchase order form" className="space-y-4">
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <Card title={order ? 'Revise order' : 'New purchase order'}>
          <div className="grid min-w-0 gap-4 md:grid-cols-3">
            <div>
              <Picker label="Supplier" kind="supplier" schema={poSupplier} onPick={setSupplier} />
              <p className="mt-2 text-sm">
                {supplier?.name ?? 'Choose a supplier who accepts KES.'}
              </p>
            </div>
            <div>
              <Picker
                label="Receiving warehouse"
                kind="warehouse"
                schema={poSite}
                onPick={setWarehouse}
              />
              <p className="mt-2 text-sm">{warehouse?.name ?? 'Choose an authorized site.'}</p>
            </div>
            <label className="min-w-0 text-sm font-medium">
              Expected delivery
              <input
                className={field}
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
          </div>
        </Card>
        <Card title="Items and prices · KES">
          <p className="mb-3 text-sm text-slate-600">
            Enter the price per purchase unit before tax. Enter one fixed discount and any
            separately quoted tax for the entire line. Leave both at zero if none. Use no extra
            freight or estimated rates.
          </p>
          {order && (
            <p className="mb-3 text-sm">
              Saved lines retain their quoted conversion. Use Replace item to choose another pack or
              refresh changed details.
            </p>
          )}
          {lines.map(({ item, input }, i) => {
            const change = (next: Entry) => setLines(lines.map((v, j) => (i === j ? next : v)));
            const patch = (values: Partial<POLineInput>) =>
              change({ item, input: { ...input, ...values } });
            const result = results[i]!;
            const preview = calculate({
              item,
              input: { ...input, unitPrice: '0', tax: '0', discount: '0' },
            });
            const choices = [
              ...new Set([item.baseUnit, ...item.unitConversions.map((c) => c.unit)]),
            ].filter(
              (u) =>
                resolvePurchaseUnit(item, u).ok &&
                !purchasePreferenceIssue(item, u === item.baseUnit ? null : u),
            );
            return (
              <fieldset
                key={i + '-' + item.id}
                className="my-4 min-w-0 rounded-lg border border-slate-200 p-3"
              >
                <legend className="px-1 font-semibold">
                  {i + 1}. {item.sku} · {item.name}
                </legend>
                <div className="grid gap-3 text-sm font-medium sm:grid-cols-3 lg:grid-cols-5">
                  <label>
                    Purchase unit
                    <select
                      className={field}
                      value={input.unit}
                      onChange={(e) => patch({ unit: e.target.value })}
                    >
                      {!choices.includes(input.unit) && (
                        <option value={input.unit}>Check this unit</option>
                      )}
                      {choices.map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                  {(
                    [
                      ['quantity', 'Quantity'],
                      ['unitPrice', 'Unit price'],
                      ['discount', 'Discount'],
                      ['tax', 'Tax'],
                    ] as const
                  ).map(([key, title]) => (
                    <label key={key}>
                      {title}
                      <input
                        className={field}
                        value={input[key]}
                        onChange={(e) => patch({ [key]: e.target.value })}
                        required
                        inputMode="decimal"
                        maxLength={80}
                      />
                    </label>
                  ))}
                </div>
                <div
                  aria-live="polite"
                  className="my-3 flex flex-wrap justify-between gap-2 text-sm"
                >
                  {typeof preview !== 'string' && (
                    <p>
                      {input.quantity} {input.unit} × {preview.factor} ={' '}
                      <b>
                        {preview.baseQuantity} {preview.baseUnit}
                      </b>
                    </p>
                  )}
                  {typeof result === 'string' ? (
                    <span className="text-red-700">
                      {input.unitPrice ? result : 'Enter a unit price.'}
                    </span>
                  ) : (
                    <b>KES {kesText(result.totalCents)}</b>
                  )}
                </div>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <details className="min-w-0">
                    <summary className="cursor-pointer py-2 text-sm text-blue-700">
                      Replace item
                    </summary>
                    <Picker
                      label="Replacement"
                      schema={poItem}
                      kind="item"
                      onPick={(next) => change(entry(next))}
                    />
                  </details>
                  <button
                    type="button"
                    className={button}
                    onClick={() => setLines(lines.filter((_, j) => j !== i))}
                  >
                    Remove line {i + 1}
                  </button>
                </div>
              </fieldset>
            );
          })}
          {lines.length < 100 ? (
            <Picker
              label="Add item"
              schema={poItem}
              kind="item"
              onPick={(item) => setLines([...lines, entry(item)])}
            />
          ) : (
            <p>Maximum 100 lines.</p>
          )}
          {totals && (
            <div
              className="mt-4 space-y-1 rounded-lg bg-slate-50 p-4 text-right text-sm"
              aria-live="polite"
            >
              <p>
                Subtotal {kesText(totals.grossCents)} · Discount {kesText(totals.discountCents)} ·
                Tax {kesText(totals.taxCents)}
              </p>
              <strong className="text-lg">Total KES {kesText(totals.totalCents)}</strong>
            </div>
          )}
        </Card>
        {(error || limit) && (
          <p role="alert" className="text-red-700">
            {limit || error}
          </p>
        )}
        <div className="flex gap-3">
          <button className={primary}>Save draft</button>
          <button type="button" className={button} onClick={cancel}>
            Discard changes
          </button>
        </div>
      </fieldset>
    </form>
  );
}
