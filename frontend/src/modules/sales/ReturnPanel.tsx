import { useCallback, useState, useRef, useEffect, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  commercialRights as rights,
  returnHistory,
  returnResponse,
  returnCosts,
  returnCommand,
  kesText,
  type CustomerReturn,
  type PostedDelivery,
  type ReturnHistory,
  type z,
} from '@ims/shared';
import { useAuth } from '../auth/auth-context';
import { ApiRequestError } from '../../lib/api';
import { downloadSheet } from '../../lib/single-sheet';
import { PrintCopy } from './DraftDocument';
import { field, primary, secondary } from './display';

const date = (v: string) =>
  new Date(v).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' }) + ' EAT';
type Group = ReturnHistory['remaining'][number];
const tracking = (x: Group) =>
  x.serial ? ' · Serial ' + x.serial : x.batch ? ' · Batch ' + x.batch : '';
const title = (x: Group) => x.sku + ' · ' + x.name + tracking(x);
function Document({ record: r }: { record: CustomerReturn }) {
  return (
    <article className="space-y-2 [overflow-wrap:anywhere]">
      <h3 className="font-semibold">
        {r.status} customer return · {r.reference}
      </h3>
      <p>
        {r.customer.name} · {r.customer.customerNo} · {r.order} · {r.number}
      </p>
      <p>
        {r.origin.name} → {r.destination.name} · Revision {r.revision} · {date(r.at)}
      </p>
      <p>
        Handover {r.handover.reference} · {date(r.handover.at)}
      </p>
      <p>Reason · {r.reason}</p>
      {r.discrepancy && <p>Difference · {r.discrepancy}</p>}
      {r.inspection && <p>Inspection · {r.inspection}</p>}
      {r.decisionReason && <p>Review · {r.decisionReason}</p>}
      {r.lines.map((x) => (
        <div key={x.row} className="border-t py-2 break-inside-avoid">
          <p className="font-semibold">
            Line {x.line} · {title(x)}
          </p>
          <p>
            Requested {x.requested} {x.baseUnit}
            {x.received !== null && ' · Received ' + x.received + ' ' + x.baseUnit}
          </p>
          {x.condition && (
            <p>
              {r.status === 'Posted' ? 'Restocked' : 'Proposed saleable'} {x.condition.restock}{' '}
              {x.baseUnit} · Quarantine {x.condition.quarantine} {x.baseUnit} · Damaged{' '}
              {x.condition.damaged} {x.baseUnit}
            </p>
          )}
          <p>
            Original unit · 1 {x.unit} = {x.factor} {x.baseUnit}
          </p>
        </div>
      ))}
      {r.status === 'Rejected' && (
        <p>Keep all received goods on hold. Ask a supervisor about next steps.</p>
      )}
      {r.status === 'Approved' && r.expiresAt && <p>Approval expires {date(r.expiresAt)}</p>}
      {!r.movements.length && <p>No stock moved at this step.</p>}
      {r.movements.map((m) => (
        <p key={m.reference}>
          Line {m.line} · {m.reference} · {m.quantity}{' '}
          {r.lines.find((x) => x.line === m.line)?.baseUnit}
        </p>
      ))}
      <p>Original delivery unchanged. No credit note or refund.</p>
    </article>
  );
}

function Quantity({ x, label, name }: { x: Group; label: string; name: string }) {
  return (
    <label className="block min-w-0">
      {label} {x.row} ({x.baseUnit})
      {x.serial ? (
        <select className={field} name={name} required defaultValue="">
          <option value="">Select</option>
          <option value="0">0</option>
          <option value="1">1</option>
        </select>
      ) : (
        <input
          className={field}
          name={name}
          inputMode="decimal"
          required
          maxLength={80}
          placeholder="0"
          pattern="[0-9]+([.][0-9]+)?"
        />
      )}
    </label>
  );
}
function Reason({ label }: { label: string }) {
  return (
    <label className="block">
      {label}
      <textarea required minLength={4} maxLength={300} name="reason" className={field} />
      <span className="text-xs">4–300 characters. Leave out prices and personal details.</span>
    </label>
  );
}
function Steps({
  history: h,
  current: r,
  can,
  submit,
}: {
  history: ReturnHistory;
  current: CustomerReturn | undefined;
  can: (p: string) => boolean;
  submit: (body: object) => void;
}) {
  const [confirm, ask] = useState(false);
  const [now, tick] = useState(() => Date.now());
  const expires = r?.expiresAt;
  useEffect(() => {
    if (!expires) return;
    const timer = setTimeout(
      () => tick(Date.now()),
      Math.max(0, Date.parse(expires) - Date.now() + 1),
    );
    return () => clearTimeout(timer);
  }, [expires]);
  if (!h.handover)
    return (
      <p>Waiting for verified customer handover. A stock issue alone cannot start a return.</p>
    );
  const send = (action: string) => (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const read = (key: string) => String(data.get(key) ?? '').trim();
    const reason = read('reason');
    if (!r) {
      submit({
        action,
        binding: h.binding,
        destination: read('site'),
        reason,
        lines: h.remaining.map((x) => ({ row: x.row, quantity: read('qty' + x.row) })),
      });
      return;
    }
    const link = { reference: r.reference, revision: r.revision, action };
    if (action === 'receive')
      submit({
        ...link,
        counts: r.lines.map((x) => ({ row: x.row, quantity: read('qty' + x.row) })),
        discrepancy: reason || null,
      });
    else if (action === 'inspect')
      submit({
        ...link,
        inspection: reason,
        lines: r.lines.map(({ row }) => ({
          row,
          restock: read('restock' + row),
          quarantine: read('quarantine' + row),
          damaged: read('damaged' + row),
        })),
      });
    else
      submit({
        ...link,
        reason,
        decision: (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value'),
      });
  };
  if (!r) {
    if (!h.remaining.length) return <p>No remaining units for this delivery.</p>;
    if (!can(rights.returnRequest))
      return <p>No open return. Ask an authorized operator to start one.</p>;
    return (
      <form onSubmit={send('request')} className="space-y-3">
        <p className="font-semibold">1 · Request a return</p>
        <p>Handover verified · {date(h.handover.at)}. Enter base units. Use zero to skip a row.</p>
        <label className="block">
          Receiving warehouse
          <select
            name="site"
            className={field}
            defaultValue={h.sites.length === 1 ? h.sites[0]?.id : ''}
            required
          >
            <option value="">Choose a warehouse</option>
            {h.sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} · {s.name}
              </option>
            ))}
          </select>
        </label>
        {h.remaining.map((x) => (
          <div key={x.row} className="border-t pt-2">
            <p className="font-semibold">{title(x)}</p>
            <p>
              Eligible {x.available} {x.baseUnit} · 1 {x.unit} = {x.factor} {x.baseUnit}
            </p>
            <Quantity x={x} label="Return quantity" name={'qty' + x.row} />
          </div>
        ))}
        <Reason label="Return reason" />
        <button className={primary}>Request return</button>
      </form>
    );
  }
  const expired = expires && Date.parse(expires) <= now;
  const approve = r.status === 'Inspected' || expired;
  return (
    <div className="space-y-4">
      <Document record={r} />
      {r.status === 'Requested' && can(rights.returnReceive) && (
        <form className="space-y-3" onSubmit={send('receive')}>
          <h4 className="font-semibold">2 · Record physical custody at {r.destination.name}</h4>
          <p>
            Count only the goods in front of you. Keep them separate until inspected and posted.
          </p>
          {r.lines.map((x) => (
            <div key={x.row}>
              <p>
                {title(x)} · Requested {x.requested} {x.baseUnit}
              </p>
              <Quantity x={x} label="Received quantity" name={'qty' + x.row} />
            </div>
          ))}
          <label className="block">
            Discrepancy reason (required for a short receipt)
            <input className={field} minLength={4} maxLength={300} name="reason" />
          </label>
          <button className={primary}>Record custody</button>
        </form>
      )}
      {r.status === 'Received' && can(rights.returnInspect) && (
        <form className="space-y-3" onSubmit={send('inspect')}>
          <h4 className="font-semibold">3 · Inspect each item</h4>
          <p>
            Split the received quantity across the three conditions. Enter zero where none apply.
          </p>
          {r.lines.map((x) => (
            <div key={x.row}>
              <p>
                {title(x)} · Received {x.received} {x.baseUnit}
              </p>
              <div className="grid gap-2 lg:grid-cols-3">
                <Quantity x={x} label="Saleable" name={'restock' + x.row} />
                <Quantity x={x} label="Quarantine" name={'quarantine' + x.row} />
                <Quantity x={x} label="Damaged" name={'damaged' + x.row} />
              </div>
            </div>
          ))}
          <Reason label="Inspection findings" />
          <button className={primary}>Save inspection</button>
        </form>
      )}
      {approve && (
        <p>
          4 · A different verified person must check the evidence. Keep the original sessions open.
        </p>
      )}
      {can(rights.returnReview) && (
        <form className="space-y-2" onSubmit={send('review')}>
          <Reason label="Independent review reason" />
          <div className="flex flex-wrap gap-2">
            {approve && (
              <button className={primary} value="Approved">
                Approve return
              </button>
            )}
            <button className={secondary} value="Rejected">
              Reject return
            </button>
          </div>
          <p>Rejection keeps received units on hold.</p>
        </form>
      )}
      {expired && <p role="alert">Approval expired. Request another independent review.</p>}
      {r.status === 'Approved' && !expired && can(rights.returnPost) && (
        <div className="space-y-2">
          <p>5 · The approving reviewer may post with separate permission.</p>
          {!confirm ? (
            <button className={primary} onClick={() => ask(true)}>
              Review return posting
            </button>
          ) : (
            <>
              <p>
                Only saleable units will enter stock at {r.destination.name}. Check every quantity
                above.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  className={primary}
                  onClick={() =>
                    submit({ action: 'post', reference: r.reference, revision: r.revision })
                  }
                >
                  Confirm return posting
                </button>
                <button className={secondary} onClick={() => ask(false)}>
                  Cancel posting
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
export function ReturnPanel({ note, path }: { note: PostedDelivery; path: string }) {
  const [open, show] = useState(false);
  return (
    <div className="rounded-lg border border-slate-200 p-3 my-3 space-y-3 [overflow-wrap:anywhere]">
      <button className={secondary} aria-expanded={open} onClick={() => show(!open)}>
        {open ? 'Close customer returns' : 'Customer returns'}
      </button>
      {open && <Returns note={note} url={path + '/returns'} />}
    </div>
  );
}
function Returns({ note, url }: { note: PostedDelivery; url: string }) {
  const { authorizedRequest, user } = useAuth(),
    client = useQueryClient();
  const target = { number: note.number, version: note.version };
  const can = (p: string) => Boolean(user?.permissions.includes(p));
  const history = useQuery({
    queryKey: ['customer-returns', user?.id, note.number, note.version],
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      authorizedRequest(url, returnHistory, {
        method: 'POST',
        signal,
        body: { ...target, action: 'history' },
      }),
  });
  const [busy, setBusy] = useState(false),
    [error, fail] = useState(''),
    [notice, say] = useState(''),
    [denied, lock] = useState(false);
  const [copy, print] = useState<CustomerReturn | null>(null);
  const done = useCallback(() => print(null), []);
  const [report, reveal] = useState<z.infer<typeof returnCosts>['data'] | null>(null);
  const [search, find] = useState('');
  const retry = useRef<{ signature: string; key: string } | null>(null);
  const h = history.data;
  const latest = h?.data.at(-1);
  const current = latest && !['Rejected', 'Posted'].includes(latest.status) ? latest : undefined;
  async function run(input: object, action = 'save') {
    if (busy) return;
    setBusy(true);
    fail('');
    say('');
    reveal(null);
    try {
      if (action === 'reload') {
        await history.refetch();
        return;
      }
      const body = { ...target, ...input };
      if (action === 'costs') {
        reveal((await authorizedRequest(url, returnCosts, { method: 'POST', body })).data);
        return;
      }
      if (action === 'print' || action === 'excel') {
        const { data } = await authorizedRequest(url, returnResponse, { method: 'POST', body });
        if (action === 'print') print(data);
        else {
          const { returnWorkbook } = await import('./return-workbook');
          downloadSheet(returnWorkbook(data), data.reference + '.xlsx');
        }
        return;
      }
      const signature = JSON.stringify(body);
      if (retry.current?.signature !== signature)
        retry.current = { signature, key: crypto.randomUUID() };
      const command = returnCommand.safeParse({ ...body, requestId: retry.current.key });
      if (!command.success) {
        fail(
          'Check the reason and base quantities. Enter positive amounts or zero, using up to 34 significant digits.',
        );
        return;
      }
      const { data } = await authorizedRequest(url, returnResponse, {
        method: 'POST',
        body: command.data,
      });
      retry.current = null;
      say(
        data.reference +
          ' · ' +
          data.status +
          (data.movements.length ? ' · Saleable stock restored.' : ' · No stock moved.'),
      );
      await history.refetch();
      if (data.status === 'Posted')
        await Promise.all(
          [
            ['pick-preview'],
            ['pick-orders'],
            ['inventory', 'balances'],
            ['inventory', 'balance'],
            ['inventory', 'movements'],
          ].map((queryKey) => client.invalidateQueries({ queryKey })),
        );
    } catch (e) {
      if (e instanceof ApiRequestError && [401, 403, 404].includes(e.status)) {
        lock(true);
        print(null);
      } else if (e instanceof ApiRequestError && [400, 409].includes(e.status)) fail(e.message);
      else
        fail(
          e instanceof RangeError
            ? 'Excel cannot represent these figures safely. Use the print copy.'
            : 'Response unavailable. Reload history or retry the same action.',
        );
    } finally {
      setBusy(false);
    }
  }
  if (denied)
    return (
      <p role="alert">
        Customer returns unavailable. Check permissions and access to both warehouses.
      </p>
    );
  if (history.isError)
    return (
      <div role="alert">
        Unable to verify return history.{' '}
        <button className={secondary} onClick={() => void run({}, 'reload')}>
          Retry return history
        </button>
      </div>
    );
  if (!h) return <p role="status">Checking return eligibility…</p>;
  return (
    <fieldset className="min-w-0 space-y-3" disabled={busy || history.isFetching}>
      <legend className="font-semibold">Customer returns · {note.number}</legend>
      <p>
        Quarantined, damaged and uninspected goods stay out of saleable stock. No refund or credit
        note.
      </p>
      <button className={secondary} onClick={() => void run({}, 'reload')}>
        Reload returns
      </button>
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p role="alert" className="text-red-800">
          {error}
        </p>
      )}
      {latest?.status === 'Rejected' && <Document record={latest} />}
      <Steps key={h.binding} history={h} current={current} can={can} submit={(v) => void run(v)} />
      {h.data.length > 0 && (
        <details>
          <summary className="cursor-pointer py-3 font-semibold text-blue-800">
            Return history ({h.data.length})
          </summary>
          <label className="block">
            Find return or movement
            <input className={field} value={search} onChange={(e) => find(e.target.value)} />
          </label>
          {h.data
            .slice()
            .reverse()
            .filter((r) =>
              [r.reference, ...r.movements.map((m) => m.reference)].some((x) =>
                x.toUpperCase().includes(search.trim().toUpperCase()),
              ),
            )
            .map((r) => (
              <div key={r.reference + r.revision} className="border-t py-3 space-y-2">
                <Document record={r} />
                {r.status === 'Posted' && (
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        ['print', 'Print return', rights.returnPrint],
                        ['excel', 'Export return Excel', rights.returnExport],
                        ['costs', 'Check return value', rights.returnCosts],
                      ] as const
                    ).map(
                      ([action, text, right]) =>
                        can(right) &&
                        (action !== 'costs' ||
                          (can(rights.issueCosts) && can('inventory.costs.read'))) && (
                          <button
                            key={action}
                            className={secondary}
                            onClick={() =>
                              void run(
                                { action, reference: r.reference, revision: r.revision },
                                action,
                              )
                            }
                          >
                            {text}
                          </button>
                        ),
                    )}
                    {report?.reference === r.reference && (
                      <div role="status">
                        <p>Restored saleable value KES {kesText(report.restoredCents)}</p>
                        {report.slices.map((x) => (
                          <p key={x.reference}>
                            {x.original} → {x.reference} · KES {kesText(x.restoredCents)}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
        </details>
      )}
      {copy &&
        createPortal(
          <PrintCopy close={done}>
            <h1>Inventory inc</h1>
            <Document record={copy} />
          </PrintCopy>,
          document.body,
        )}
    </fieldset>
  );
}
