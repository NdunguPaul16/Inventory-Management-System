import { kesText, type PriceDecision } from '@ims/shared';
import { field, secondary } from './display';
export function Suggestion({
  price,
  failed,
  refresh,
  review,
  overridden,
  canOverride,
  reason,
  setReason,
  accept,
}: {
  price: PriceDecision | undefined;
  failed: boolean;
  refresh: () => void;
  review: boolean;
  overridden: boolean;
  canOverride: boolean;
  reason: string;
  setReason: (s: string) => void;
  accept: (usePrice: boolean) => void;
}) {
  if (!price && !failed) return <p role="status">Checking selling price…</p>;
  const warnings = price?.warnings.filter((w) => w !== 'missing').join(', ');
  return (
    <div className="space-y-2 rounded-lg bg-slate-50 p-3" aria-live="polite">
      {!price || price.source === 'conflict' ? (
        <p role="alert">
          {failed
            ? 'Unable to check this price. Check the customer and item, then retry.'
            : 'Conflicting prices or changed units. Ask a price manager to review.'}
        </p>
      ) : (
        <>
          {warnings && <p className="font-medium text-amber-900">Skipped terms · {warnings}</p>}
          {price.originalCents ? (
            <p>
              Suggested KES {kesText(price.originalCents)} ·{' '}
              {price.listName ?? (price.source === 'customer' ? 'Customer price' : 'Item default')}
            </p>
          ) : (
            <p>No valid price. Enter a manual selling price.</p>
          )}
          {review && (
            <p role="alert">
              Review current terms before saving. Saved prices stay unchanged until you save a
              revision.
            </p>
          )}
          {(review || overridden) && (
            <button className={secondary} onClick={() => accept(!!price.originalCents)}>
              {price.originalCents ? 'Use suggested price' : 'Acknowledge missing price'}
            </button>
          )}
          {overridden && canOverride && (
            <>
              <p>Independent approval will be required. Discounts are unavailable.</p>
              <label className="block">
                Override reason
                <input
                  className={field}
                  required
                  value={reason}
                  maxLength={240}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              {review && (
                <button className={secondary} onClick={() => accept(false)}>
                  Keep entered price for review
                </button>
              )}
            </>
          )}
          {overridden && !canOverride && (
            <p role="alert">
              This price requires override permission. Use the suggestion or ask a manager.
            </p>
          )}
          <details>
            <summary className="cursor-pointer py-2 text-blue-800">Pricing details</summary>
            <p>Checked {price.date} · Nairobi</p>
            {price.start && (
              <p>
                Version {price.version} · From {price.start} to {price.end ?? 'open ended'}
              </p>
            )}
          </details>
        </>
      )}
      <button className={secondary} onClick={refresh}>
        Refresh price
      </button>
    </div>
  );
}
