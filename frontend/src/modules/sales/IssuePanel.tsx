import { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  commercialRights as rights,
  issueList,
  issueResponse,
  issueCosts,
  releaseResponse,
  deliveryLatest,
  kesText,
  type IssueCommand,
  type PickingPreview,
  type PostedDelivery,
  type z,
} from '@ims/shared';
import { Card } from '../../components/Card';
import { useAuth } from '../auth/auth-context';
import { ApiRequestError } from '../../lib/api';
import { downloadSheet } from '../../lib/single-sheet';
import { PrintCopy } from './DraftDocument';
import { primary, secondary } from './display';
import { CorrectionPanel } from './CorrectionPanel';
import { ReturnPanel } from './ReturnPanel';

function date(value: string) {
  return new Date(value).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' }) + ' EAT';
}
function Evidence({ note }: { note: PostedDelivery }) {
  return (
    <article className="space-y-2 [overflow-wrap:anywhere]">
      <h3 className="font-bold">Posted delivery note · {note.number}</h3>
      <p>
        {note.content.number} · {note.content.customer.name} · {note.content.warehouse}
      </p>
      <p>
        Stock issued {date(note.postedAt)} · {note.progress} at issue
      </p>
      <p>
        Checked {date(note.checkedAt)} · Revision {note.version} · Not a fiscal invoice
      </p>
      {note.content.lines.map((l) => (
        <div className="border-t py-2 break-inside-avoid" key={l.line}>
          <p>
            {l.line}. {l.name} · {l.sku}
          </p>
          <p>
            Issued {l.planned} {l.unit} · {l.plannedBase} {l.baseUnit} · Left after issue{' '}
            {l.remaining} {l.baseUnit}
          </p>
          <p>
            1 {l.unit} = {l.factor} {l.baseUnit} ·{' '}
            {note.movements.find((m) => m.line === l.line)?.reference ?? 'No movement'}
          </p>
          {l.batches.map((b, i) => (
            <p key={i}>
              Batch {b.batch} · {b.quantity} {l.baseUnit}
            </p>
          ))}
          {!!l.serials.length && <p>Serials · {l.serials.join(', ')}</p>}
        </div>
      ))}
    </article>
  );
}

export function IssuePanel({ order }: { order: PickingPreview }) {
  const { authorizedRequest, user } = useAuth();
  const cache = useQueryClient();
  const can = (p: string) => user?.permissions.includes(p);
  const path = '/sales/reviews/deliveries/' + order.id;
  const [busy, setBusy] = useState(false);
  const [notice, say] = useState('');
  const [error, fail] = useState('');
  const [blocked, block] = useState(false);
  const [print, copy] = useState<PostedDelivery | null>(null);
  const done = useCallback(() => copy(null), []);
  const [costs, show] = useState<z.infer<typeof issueCosts>['data'] | null>(null);
  const [confirm, ask] = useState<IssueCommand | null>(null);
  const draft = useQuery({
    queryKey: ['delivery-note', user?.id, order.id],
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    enabled: !!can(rights.deliveryRead) && !!(can(rights.issue) || can(rights.release)),
    queryFn: ({ signal }) => authorizedRequest(path, deliveryLatest, { signal }),
  });
  const list = useQuery({
    queryKey: ['issued', user?.id, order.id],
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) => authorizedRequest(path + '/posted', issueList, { signal }),
  });
  const note = draft.isError ? null : draft.data?.data;
  const check = list.data?.check;
  const matching = check && note && check.version === note.version && check.number === note.number;
  const refresh = async () => {
    await Promise.all(
      ['issued', 'delivery-note', 'pick-preview'].map((k) =>
        cache.invalidateQueries({ queryKey: [k, user?.id, order.id] }),
      ),
    );
    await cache.invalidateQueries({ queryKey: ['pick-orders'] });
  };
  async function run(job: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    fail('');
    say('');
    show(null);
    try {
      await job();
    } catch (e) {
      if (e instanceof ApiRequestError && [401, 403, 404].includes(e.status)) {
        block(true);
        copy(null);
        ask(null);
      } else if (e instanceof ApiRequestError && [400, 409].includes(e.status)) {
        fail(e.message);
        ask(null);
      } else
        fail(
          e instanceof RangeError
            ? 'Spreadsheet precision or tracking limits exceeded. Use the recorded delivery.'
            : 'Result uncertain. Reload posted deliveries or retry the same request before dispatch.',
        );
    } finally {
      setBusy(false);
    }
  }
  async function release() {
    if (!note) return;
    const { data } = await authorizedRequest(path + '/release', releaseResponse, {
      method: 'POST',
      body: { number: note.number, version: note.version },
    });
    ask(null);
    say('Checked for issue until ' + date(data.expiresAt) + '. Stock has not moved.');
    await list.refetch();
  }
  async function post(input: IssueCommand) {
    const { data } = await authorizedRequest(path + '/issue', issueResponse, {
      method: 'POST',
      body: input,
    });
    ask(null);
    say('Stock issued · ' + data.number + ' · ' + data.progress);
    await refresh();
  }
  async function output({ number, version }: PostedDelivery, format: 'print' | 'excel' | 'costs') {
    if (format === 'costs') {
      show(
        (
          await authorizedRequest(path + '/posted/costs', issueCosts, {
            method: 'POST',
            body: { number, version },
          })
        ).data,
      );
      return;
    }
    const { data } = await authorizedRequest(path + '/posted/copy', issueResponse, {
      method: 'POST',
      body: { number, version, format },
    });
    if (format === 'print') copy(data);
    else {
      const { deliveryWorkbook } = await import('./delivery-workbook');
      downloadSheet(deliveryWorkbook(data), data.number + '-posted.xlsx');
    }
  }
  if (blocked || list.isError)
    return (
      <Card>
        <p role="alert">Posted deliveries unavailable. Verify your assignment and access.</p>
        <button
          className={secondary}
          onClick={() => {
            block(false);
            void refresh();
          }}
        >
          Reload deliveries
        </button>
      </Card>
    );
  if (!list.data || list.isFetching) return <p role="status">Checking posted deliveries…</p>;
  return (
    <Card title="Stock issue and delivery history">
      <div className="space-y-3 [overflow-wrap:anywhere]">
        {draft.isError && <p role="alert">Current draft unavailable. Reload before issuing.</p>}
        {note && can(rights.deliveryRead) && !draft.isFetching && (
          <div className="space-y-2">
            <p className="font-medium">
              {note.number} · Revision {note.version} · {order.warehouse}
            </p>
            {!confirm && can(rights.deliveryCheck) && can(rights.release) && (
              <>
                <p>
                  Verify quantities and tracking above. Only an independent operator may check or
                  issue this delivery.
                </p>
                <button className={secondary} disabled={busy} onClick={() => void run(release)}>
                  Check for stock issue
                </button>
              </>
            )}
            {can(rights.issue) &&
              (matching ? (
                <div className="space-y-2">
                  <p>Check expires {date(check.expiresAt)}. Stock will be verified again.</p>
                  {confirm?.checkId === check.checkId ? (
                    <div className="space-y-2 rounded-lg bg-amber-50 p-3 text-amber-950">
                      <p role="alert">
                        Confirm stock issue for {order.customer.name} from {order.warehouse}. This
                        reduces stock immediately and cannot be undone here.
                      </p>
                      {note.content.lines
                        .filter((l) => l.plannedBase !== '0')
                        .map((l) => (
                          <p key={l.line}>
                            {l.name} · {l.planned} {l.unit} ({l.plannedBase} {l.baseUnit})
                          </p>
                        ))}
                      <div className="flex flex-wrap gap-2">
                        <button
                          className={primary}
                          disabled={busy}
                          onClick={() => void run(() => post(confirm))}
                        >
                          Confirm stock issue
                        </button>
                        <button className={secondary} disabled={busy} onClick={() => ask(null)}>
                          Cancel issue
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      className={primary}
                      disabled={busy}
                      onClick={() =>
                        ask({
                          number: note.number,
                          version: note.version,
                          checkId: check.checkId,
                          requestId: crypto.randomUUID(),
                        })
                      }
                    >
                      Review stock issue
                    </button>
                  )}
                </div>
              ) : (
                <p>A current independent check is required before posting.</p>
              ))}
          </div>
        )}
        {busy && <p role="status">Verifying delivery…</p>}
        {notice && <p role="status">{notice}</p>}
        {error && (
          <p role="alert" className="text-red-800">
            {error}
          </p>
        )}
        <button
          disabled={busy}
          className={secondary}
          onClick={() => {
            ask(null);
            void run(refresh);
          }}
        >
          Reload deliveries
        </button>
        {!list.data.data.length && <p>No posted deliveries for this order.</p>}
        {list.data.data.map((n) => (
          <details key={n.number}>
            <summary className="cursor-pointer py-2 font-semibold text-blue-800">
              Posted {n.number} · {date(n.postedAt)}
            </summary>
            <Evidence note={n} />
            {can(rights.reversalRead) && <CorrectionPanel path={path} note={n} />}
            {can(rights.returnRead) && <ReturnPanel path={path} note={n} />}
            <div className="flex flex-wrap gap-2">
              {can(rights.issuePrint) && (
                <button
                  className={secondary}
                  disabled={busy}
                  onClick={() => void run(() => output(n, 'print'))}
                >
                  Print posted note
                </button>
              )}
              {can(rights.issueExport) && (
                <button
                  className={secondary}
                  disabled={busy}
                  onClick={() => void run(() => output(n, 'excel'))}
                >
                  Export posted Excel
                </button>
              )}
              {can(rights.issueCosts) && can('inventory.costs.read') && (
                <button
                  className={secondary}
                  disabled={busy}
                  onClick={() => void run(() => output(n, 'costs'))}
                >
                  Verify FIFO costs
                </button>
              )}
            </div>
            {costs?.number === n.number &&
              can(rights.issueCosts) &&
              can('inventory.costs.read') && (
                <div>
                  <p>Reconciled · Actual FIFO cost KES {kesText(costs.actualCents)}</p>
                  {costs.lines.map((l) => (
                    <p key={l.line}>
                      Line {l.line} · {l.reference} · KES {kesText(l.actualCents)} ·{' '}
                      {l.slices
                        .map((s) => s.quantity + ' at a total of KES ' + kesText(s.actualCents))
                        .join(' + ')}
                    </p>
                  ))}
                </div>
              )}
          </details>
        ))}
        {print &&
          createPortal(
            <PrintCopy close={done}>
              <h1>Inventory inc</h1>
              <Evidence note={print} />
            </PrintCopy>,
            document.body,
          )}
      </div>
    </Card>
  );
}
