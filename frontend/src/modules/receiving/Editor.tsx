import { useState } from 'react';
import {
  combineQuantity,
  receiveLine,
  receiveQuantity,
  receiptDraft,
  kesText,
  z,
  type ReceiptView as Receipt,
  type ReceiptSourceView as ReceiptSource,
  type ReceiptDraft,
} from '@ims/shared';
import { Card } from '../../components/Card';
import { button, field, primary } from '../purchases/OrderEditor';

type Input = { quantity: string; inBase: boolean; batch: string; serials: string };
export function Editor({
  source,
  original,
  onSave,
  busy,
  onReload,
}: {
  source: ReceiptSource;
  original: Receipt | undefined;
  onSave: (value: ReceiptDraft) => void;
  busy: boolean;
  onReload: () => void;
}) {
  const { order, progressVersion, progress } = source;
  const [reference, setReference] = useState(original?.deliveryNote ?? '');
  const [date, setDate] = useState(original?.deliveryDate ?? '');
  const [confirmed, confirm] = useState(false);
  const [today] = useState(() => new Date(Date.now() + 10800000).toISOString().slice(0, 10));
  const [values, setValues] = useState<Input[]>(() =>
    order.lines.map((_, i) => {
      const line = original?.lines.find((l) => l.lineIndex === i);
      return {
        quantity: line?.quantity ?? '',
        inBase: !!line?.inBase,
        batch: line?.batch ?? '',
        serials: line?.serials.join('\n') ?? '',
      };
    }),
  );
  const rows = order.lines.map((l, i) => {
    const v = values[i]!;
    const serials = v.serials
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    const before = combineQuantity(l.baseQuantity, progress[i]!.quantity, true);
    if (!v.quantity && !v.batch && !serials.length) return { before };
    const input = {
      lineIndex: i,
      quantity: v.quantity,
      inBase: v.inBase,
      batch: v.batch || null,
      serials,
    };
    try {
      const prior = progress[i]!;
      if ('costReviewRequired' in l && l.costReviewRequired)
        throw new Error('This line requires separate review before receiving.');
      return {
        before,
        input,
        preview:
          'grossCents' in l && 'cents' in prior
            ? receiveLine(l, prior, input)
            : receiveQuantity(l, prior, input),
      };
    } catch (error) {
      return {
        before,
        error:
          error instanceof z.ZodError
            ? 'Enter a positive decimal and valid tracking references.'
            : error instanceof Error
              ? error.message
              : 'Check this line.',
      };
    }
  });
  const result = receiptDraft.safeParse({
    order: {
      orderId: order.id,
      warehouseId: order.warehouse.id,
      revision: order.revision,
      version: order.version,
    },
    progressVersion,
    deliveryNote: reference,
    deliveryDate: date,
    acceptedOnly: confirmed,
    lines: rows.flatMap((r) => (r.input ? [r.input] : [])),
  });
  const change = (i: number, patch: Partial<Input>) => {
    confirm(false);
    setValues(values.map((v, k) => (k === i ? { ...v, ...patch } : v)));
  };
  return (
    <form
      className="space-y-4 text-sm text-slate-800 [overflow-wrap:anywhere]"
      onSubmit={(e) => {
        e.preventDefault();
        if (result.success && !rows.some((r) => r.error)) onSave(result.data);
      }}
    >
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <Card title={order.number + ' · ' + order.supplier.name}>
          <p>
            Receive at <strong>{order.warehouse.name}</strong> · Approved revision {order.revision}
          </p>
          <p className="my-3">
            Leave undelivered lines blank. Exclude damaged, rejected or disputed goods. Only
            independent posting changes stock.
          </p>
          {original?.reason && (
            <p className="mb-3 font-semibold">Correction requested — {original.reason}</p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              Supplier delivery note
              <input
                className={field}
                required
                maxLength={80}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            </label>
            <label>
              Actual delivery date
              <input
                type="date"
                className={field}
                required
                max={today}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
          </div>
        </Card>
        {order.lines.map((l, i) => {
          const v = values[i]!,
            { before, preview, error } = rows[i]!;
          return (
            <Card key={i} title={i + 1 + '. ' + l.name + ' · ' + l.sku}>
              <p>
                Ordered {l.quantity} {l.unit} × {l.factor} = {l.baseQuantity} {l.baseUnit}
              </p>
              <p className="mt-1">
                Already posted {progress[i]!.quantity} · Outstanding{' '}
                <strong>
                  {before} {l.baseUnit}
                </strong>
              </p>
              {(before !== '0' || !!v.quantity) && (
                <>
                  <div className="my-3 grid gap-3 sm:grid-cols-2">
                    <label>
                      Accepted quantity ({v.inBase ? l.baseUnit : l.unit})
                      <input
                        inputMode="decimal"
                        maxLength={80}
                        aria-invalid={!!error}
                        aria-describedby={'preview-' + i}
                        value={v.quantity}
                        className={field}
                        onChange={(e) => change(i, { quantity: e.target.value })}
                      />
                    </label>
                    {l.unit !== l.baseUnit && l.allowFractionalPacks && (
                      <label>
                        Count in
                        <select
                          className={field}
                          value={v.inBase ? 'base' : 'pack'}
                          onChange={(e) =>
                            change(i, { quantity: '', inBase: e.target.value === 'base' })
                          }
                        >
                          <option value="pack">{l.unit}</option>
                          <option value="base">{l.baseUnit}</option>
                        </select>
                      </label>
                    )}
                    {l.trackBatch && (
                      <label>
                        Batch reference
                        <input
                          maxLength={80}
                          className={field}
                          value={v.batch}
                          onChange={(e) => change(i, { batch: e.target.value })}
                        />
                      </label>
                    )}
                    {l.trackSerial && (
                      <label>
                        Serial numbers, one per line
                        <textarea
                          className={field}
                          value={v.serials}
                          onChange={(e) => change(i, { serials: e.target.value })}
                        />
                      </label>
                    )}
                  </div>
                  <p
                    className={error ? 'text-red-800' : 'font-medium text-blue-900'}
                    id={'preview-' + i}
                    aria-live="polite"
                  >
                    {error ??
                      (preview
                        ? 'Accept ' +
                          preview.baseQuantity +
                          ' ' +
                          l.baseUnit +
                          ' · Remaining ' +
                          preview.outstanding +
                          ' ' +
                          l.baseUnit +
                          ('allocatedCents' in preview && typeof preview.allocatedCents === 'number'
                            ? ' · Proposed KES ' + kesText(preview.allocatedCents)
                            : '')
                        : '')}
                  </p>
                </>
              )}
            </Card>
          );
        })}
        <label className="flex min-h-11 items-center gap-3">
          <input
            className="size-5"
            type="checkbox"
            checked={confirmed}
            onChange={(e) => confirm(e.target.checked)}
          />
          Only accepted goods are included.
        </label>
        <div className="flex flex-wrap gap-3">
          <button
            type="submit"
            className={primary}
            disabled={!result.success || rows.some((r) => r.error)}
          >
            Save draft
          </button>
          <button
            className={button}
            type="button"
            onClick={() => {
              confirm(false);
              onReload();
            }}
          >
            Refresh outstanding quantities
          </button>
        </div>
      </fieldset>
    </form>
  );
}
