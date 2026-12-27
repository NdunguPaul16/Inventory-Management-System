import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  commercialRights as rights,
  correctionHistory,
  correctionPreview,
  correctionResponse,
  correctionCosts,
  plannedBase,
  kesText,
  type CorrectionRecord,
  type PostedDelivery,
  type z,
} from '@ims/shared';
import { useAuth } from '../auth/auth-context';
import { ApiRequestError } from '../../lib/api';
import { downloadSheet } from '../../lib/single-sheet';
import { PrintCopy } from './DraftDocument';
import { field, primary, secondary } from './display';

const date = (value: string) =>
  new Date(value).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' }) + ' EAT';
type Preview = z.infer<typeof correctionPreview>;
function Effect({ plan }: { plan: Preview['data'] }) {
  return (
    <div className="space-y-2">
      <p>
        {plan.number} · {plan.order} · {plan.warehouse}
      </p>
      <p>Reason · {plan.reason}</p>
      {plan.lines.map((l) => (
        <div key={l.line} className="border-t py-2 break-inside-avoid">
          <p>
            {l.line}. {l.name} · {l.sku}
          </p>
          <p className="font-semibold">
            Stock increase · {l.restore} {l.baseUnit} ({l.quantity} {l.unit})
          </p>
          <p>
            Issued {l.issued} {l.unit} · 1 {l.unit} = {l.factor} {l.baseUnit}
          </p>
          <p>
            Eligible before {l.before} {l.baseUnit} · Left after {l.left} {l.baseUnit}
          </p>
          <p>Original movement · {l.original}</p>
          {l.serials.length > 0 && <p>Verify serials · {l.serials.join(', ')}</p>}
          {l.batches.map((b, i) => (
            <p key={i}>
              Batch {b.batch} · {b.quantity} {l.baseUnit}
            </p>
          ))}
        </div>
      ))}
    </div>
  );
}
function Document({ record: r }: { record: CorrectionRecord }) {
  return (
    <article className="space-y-2 [overflow-wrap:anywhere]">
      <h3 className="font-semibold">
        {r.status} delivery reversal · {r.reference}
      </h3>
      <p>
        Revision {r.revision} · {date(r.at)} · Pre-dispatch correction only
      </p>
      <Effect plan={r} />
      {r.decisionReason && <p>Review reason · {r.decisionReason}</p>}
      {r.status === 'Posted' ? (
        <>
          <p>Stock restored. No credit note or refund.</p>
          {r.movements.map((m) => (
            <p key={m.reference}>
              Line {m.line} · {m.reference} · {m.quantity}{' '}
              {r.lines.find((l) => l.line === m.line)?.baseUnit}
            </p>
          ))}
        </>
      ) : (
        <p>This revision did not move stock.</p>
      )}
    </article>
  );
}

export function CorrectionPanel({ note, path }: { note: PostedDelivery; path: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg border border-slate-200 p-3 my-3 space-y-3">
      <button className={secondary} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Close corrections' : 'Delivery corrections'}
      </button>
      {open && <Corrections note={note} url={path + '/corrections'} />}
    </div>
  );
}
function Corrections({ note, url }: { note: PostedDelivery; url: string }) {
  const { authorizedRequest, user } = useAuth();
  const client = useQueryClient();
  const can = (p: string) => user?.permissions.includes(p);
  const target = { number: note.number, version: note.version };
  const history = useQuery({
    queryKey: ['delivery-corrections', user?.id, note.content.id, note.number],
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      authorizedRequest(url, correctionHistory, {
        method: 'POST',
        signal,
        body: { ...target, action: 'history' },
      }),
  });
  const [reason, setReason] = useState('');
  const [decision, setDecision] = useState('');
  const [checked, attest] = useState(false);
  const [amounts, change] = useState(note.content.lines.map(() => '0'));
  const [preview, show] = useState<Preview | null>(null);
  const [confirm, ask] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, say] = useState('');
  const [error, fail] = useState('');
  const [denied, lock] = useState(false);
  const [retry, remember] = useState<{ signature: string; key: string } | null>(null);
  const [copy, print] = useState<CorrectionRecord | null>(null);
  const [report, reveal] = useState<z.infer<typeof correctionCosts>['data'] | null>(null);
  const [filter, select] = useState('All');
  const [search, find] = useState('');
  const done = useCallback(() => print(null), []);
  const result = history.data;
  const latest = result?.data.at(-1);
  const current =
    latest && (latest.status === 'Pending' || latest.status === 'Approved') ? latest : null;
  const [time, setTime] = useState(() => Date.now());
  const expiresAt = current?.expiresAt;
  useEffect(() => {
    if (!expiresAt) return;
    const timer = setTimeout(
      () => setTime(Date.now()),
      Math.max(0, Date.parse(expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [expiresAt]);
  const expired = expiresAt && Date.parse(expiresAt) <= time;
  const costsAllowed = can(rights.issueCosts) && can('inventory.costs.read');
  async function run(action: string, record?: CorrectionRecord, choice?: string) {
    if (busy) return;
    setBusy(true);
    say('');
    fail('');
    reveal(null);
    const body = {
      ...target,
      action,
      ...(record ? { reference: record.reference, revision: record.revision } : {}),
    };
    try {
      if (action === 'costs') {
        reveal((await authorizedRequest(url, correctionCosts, { method: 'POST', body })).data);
        return;
      }
      if (action === 'print' || action === 'excel') {
        const { data } = await authorizedRequest(url, correctionResponse, { method: 'POST', body });
        if (action === 'print') print(data);
        else {
          const { correctionWorkbook } = await import('./correction-workbook');
          downloadSheet(correctionWorkbook(data), data.reference + '.xlsx');
        }
        return;
      }
      const form = {
        ...body,
        reason,
        beforeDispatch: checked,
        lines: amounts.map((quantity, i) => ({ quantity, line: i + 1 })),
      };
      if (action === 'preview') {
        show(await authorizedRequest(url, correctionPreview, { method: 'POST', body: form }));
        return;
      }
      const input =
        action === 'request'
          ? { ...form, binding: preview?.binding }
          : action === 'review'
            ? { ...body, decision: choice, reason: decision }
            : { ...body, confirm: true };
      const signature = JSON.stringify(input);
      const requestId = retry?.signature === signature ? retry.key : crypto.randomUUID();
      remember({ signature, key: requestId });
      const { data } = await authorizedRequest(url, correctionResponse, {
        method: 'POST',
        body: { ...input, requestId },
      });
      remember(null);
      show(null);
      ask('');
      setDecision('');
      setReason('');
      attest(false);
      change(amounts.map(() => '0'));
      say(
        data.reference +
          ' · ' +
          data.status +
          (data.status === 'Posted' ? ' · Stock restored.' : ' · No stock moved.'),
      );
      await history.refetch();
      if (data.status === 'Posted') {
        await client.invalidateQueries({ queryKey: ['pick-preview', user?.id, note.content.id] });
        await client.invalidateQueries({ queryKey: ['pick-orders'] });
      }
    } catch (e) {
      if (e instanceof ApiRequestError && [401, 403, 404].includes(e.status)) {
        lock(true);
        print(null);
      } else if (e instanceof ApiRequestError && [400, 409].includes(e.status)) {
        fail(e.message);
        ask('');
        show(null);
      } else
        fail(
          e instanceof RangeError
            ? 'Excel cannot preserve these values. Use the recorded document.'
            : 'Result uncertain. Reload corrections or retry the same action before proceeding.',
        );
    } finally {
      setBusy(false);
    }
  }
  if (denied || history.isError)
    return (
      <p role="alert">
        Corrections unavailable. Check your assignment and access, then reopen the panel.
      </p>
    );
  if (!result || history.isFetching) return <p role="status">Checking correction history…</p>;
  const canRequest =
    !current && can(rights.reversalRequest) && result.remaining.some((l) => l.base !== '0');
  const invalid = note.content.lines.some((l, i) => plannedBase(amounts[i]!, l) === null);
  const rows = result.data.filter(
    (r) =>
      (filter === 'All' || r.status === filter) &&
      [r.reference, ...r.lines.map((l) => l.original), ...r.movements.map((m) => m.reference)].some(
        (k) => k.includes(search.trim().toUpperCase()),
      ),
  );
  return (
    <div className="space-y-3 [overflow-wrap:anywhere]">
      <p className="font-medium">
        Correct a mistaken issue before dispatch. For goods returned by a customer, stop and use the
        returns process.
      </p>
      <button
        className={secondary}
        disabled={busy}
        onClick={() => {
          show(null);
          ask('');
          reveal(null);
          void history.refetch();
        }}
      >
        Reload corrections
      </button>
      {notice && <p role="status">{notice}</p>}
      {busy && <p role="status">Checking delivery…</p>}
      {error && (
        <p role="alert" className="text-red-800">
          {error}
        </p>
      )}
      <fieldset disabled={busy} className="space-y-3 min-w-0">
        {canRequest && !preview && (
          <>
            <legend className="font-semibold">Prepare a correction</legend>
            <p>
              Enter the original selling units. Use zero for unaffected lines and whole numbers for
              packs and serials.
            </p>
            {result.remaining.map(({ line, quantity, base }, i) => {
              const l = note.content.lines[i]!,
                converted = plannedBase(amounts[i]!, l);
              return (
                <label key={line} className="block">
                  {line}. {l.name} · Up to {quantity} {l.unit} ({base} {l.baseUnit})
                  <input
                    aria-label={'Correct line ' + line + ' (' + l.unit + ')'}
                    className={field}
                    value={amounts[i]}
                    inputMode="decimal"
                    disabled={base === '0'}
                    aria-invalid={converted === null}
                    onChange={(e) => change(amounts.map((v, j) => (j === i ? e.target.value : v)))}
                  />
                  {converted === null ? (
                    <span className="text-red-800">Check the quantity and pack size.</span>
                  ) : (
                    <span>
                      Stock increase · {converted} {l.baseUnit}
                    </span>
                  )}
                </label>
              );
            })}
            <button
              className={secondary}
              onClick={() => change(result.remaining.map((l) => l.quantity))}
            >
              Use all remaining quantities
            </button>
            <label className="block">
              Correction reason (4–300 characters)
              <textarea
                className={field}
                maxLength={300}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <label className="flex gap-2 py-2">
              <input type="checkbox" checked={checked} onChange={(e) => attest(e.target.checked)} />
              These goods have not been dispatched.
            </label>
            <button
              className={primary}
              disabled={!checked || invalid || reason.trim().length < 4}
              onClick={() => void run('preview')}
            >
              Review correction
            </button>
          </>
        )}
        {canRequest && preview && (
          <>
            <Effect plan={preview.data} />
            <p>
              Warehouse, tracking and dependency checks passed for this preview. Verify the physical
              goods. A second person must approve and post.
            </p>
            <div className="flex gap-2 flex-wrap">
              <button className={primary} onClick={() => void run('request')}>
                Request reversal
              </button>
              <button className={secondary} onClick={() => show(null)}>
                Edit quantities
              </button>
            </div>
          </>
        )}

        {current && (
          <>
            <Document record={current} />
            <p>
              The reviewer must be a different person from both the requester and original issuer.
              Only the approving reviewer with posting access can restore stock.
            </p>
            {current.expiresAt && (
              <p>
                Approval {expired ? 'expired' : 'expires'} · {date(current.expiresAt)}
              </p>
            )}
            {can(rights.reversalReview) && (!confirm || expired) && (
              <>
                <label className="block">
                  Review reason (4–300 characters)
                  <textarea
                    className={field}
                    value={decision}
                    maxLength={300}
                    onChange={(e) => setDecision(e.target.value)}
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  {(current.status === 'Pending' || expired) && (
                    <button
                      disabled={decision.trim().length < 4}
                      className={primary}
                      onClick={() => void run('review', current, 'Approved')}
                    >
                      Approve reversal
                    </button>
                  )}
                  <button
                    disabled={decision.trim().length < 4}
                    className={secondary}
                    onClick={() => void run('review', current, 'Rejected')}
                  >
                    Reject reversal
                  </button>
                </div>
              </>
            )}
            {can(rights.reversalPost) &&
              can(rights.reversalReview) &&
              current.status === 'Approved' &&
              !expired &&
              (confirm === current.reference ? (
                <div className="space-y-2 rounded-lg bg-amber-50 text-amber-950 p-3">
                  <p role="alert">
                    Restore these quantities to {current.warehouse} immediately and reopen the
                    corresponding order quantities? Confirm the goods are still here.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button className={primary} onClick={() => void run('post', current)}>
                      Confirm stock restoration
                    </button>
                    <button className={secondary} onClick={() => ask('')}>
                      Cancel restoration
                    </button>
                  </div>
                </div>
              ) : (
                <button className={primary} onClick={() => ask(current.reference)}>
                  Review restoration
                </button>
              ))}
          </>
        )}
        {!current && result.remaining.every((l) => l.base === '0') && (
          <p>All issued quantities on this delivery have been restored.</p>
        )}
        <details>
          <summary className="cursor-pointer py-3 font-semibold text-blue-800">
            Correction history ({result.data.length})
          </summary>
          <div className="grid gap-2 sm:grid-cols-2">
            <label>
              Reversal or movement reference
              <input className={field} value={search} onChange={(e) => find(e.target.value)} />
            </label>
            <label>
              Revision status
              <select className={field} value={filter} onChange={(e) => select(e.target.value)}>
                {['All', 'Pending', 'Approved', 'Rejected', 'Posted'].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
          </div>
          {!rows.length && <p>No matching revisions.</p>}
          {rows
            .slice()
            .reverse()
            .map((r) => (
              <div className="my-3 border-t py-3 space-y-2" key={r.reference + r.revision}>
                <Document record={r} />
                {r.status === 'Posted' && (
                  <div className="flex gap-2 flex-wrap">
                    {can(rights.reversalPrint) && (
                      <button className={secondary} onClick={() => void run('print', r)}>
                        Print reversal
                      </button>
                    )}
                    {can(rights.reversalExport) && (
                      <button className={secondary} onClick={() => void run('excel', r)}>
                        Export reversal Excel
                      </button>
                    )}
                    {costsAllowed && (
                      <button className={secondary} onClick={() => void run('costs', r)}>
                        Check restored FIFO value
                      </button>
                    )}
                  </div>
                )}
                {r.status === 'Posted' && costsAllowed && report?.reference === r.reference && (
                  <div>
                    <p>
                      Reconciled · Original KES {kesText(report.originalCents)} · Restored here KES{' '}
                      {kesText(report.restoredCents)} · Net issued after this correction KES{' '}
                      {kesText(report.netCents)}
                    </p>
                    {report.slices.map((s) => (
                      <p key={s.reference}>
                        {s.original} → {s.reference} · {s.quantity} base units · KES{' '}
                        {kesText(s.restoredCents)}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            ))}
        </details>
      </fieldset>
      {copy &&
        createPortal(
          <PrintCopy close={done}>
            <h1>Inventory inc</h1>
            <Document record={copy} />
          </PrintCopy>,
          document.body,
        )}
    </div>
  );
}
