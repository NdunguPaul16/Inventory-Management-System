import { useCallback, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  receiptView as receipt,
  receiptSourceView as receiptSource,
  receiptViewDetail as receiptDetail,
  z,
  type ReceiptView as Receipt,
  type ReceiptDraft,
} from '@ims/shared';
import { Card, PageHeader } from '../../components/Card';
import { ApiRequestError } from '../../lib/api';
import { useAuth } from '../auth/auth-context';
import { button, field, primary } from '../purchases/OrderEditor';
import { localTime } from '../purchases/access';
import { grnPath, useReceiptAccess } from './access';
import { Directory } from './Directory';
import { Editor } from './Editor';
import { PrintReceipt, ReceiptDocument } from './ReceiptDocument';

const activity = z.object({
  entries: z.array(
    z.object({ action: z.string(), note: receipt, actor: z.string(), auditId: z.string() }),
  ),
  before: z.number().nullable(),
});
const result = z.object({ ok: z.boolean(), issues: z.array(z.string()), checkedLines: z.number() });
export default function ReceivingPage() {
  const access = useReceiptAccess();
  if (access.isLoading) return <p role="status">Checking receiving access…</p>;
  if (!access.isSuccess || !access.data.includes('read'))
    return (
      <Card title="Goods received">
        <p role="alert">Receiving authority unavailable. Check your warehouse assignment.</p>
        <button className={button} onClick={() => void access.refetch()}>
          Check again
        </button>
      </Card>
    );
  return <Register key={access.data.join(',')} canPrepare={access.data.includes('prepare')} />;
}
function Register({ canPrepare }: { canPrepare: boolean }) {
  const { authorizedRequest, user } = useAuth();
  const cache = useQueryClient();
  const [id, select] = useState('');
  const [order, edit] = useState('');
  const [choosing, choose] = useState(false);
  const [busy, lock] = useState(false);
  const [message, report] = useState('');
  const attempt = useRef<{ key: string; body: string } | null>(null);
  const [printing, print] = useState<Receipt | null>(null);
  const close = useCallback(() => print(null), []);
  const [events, show] = useState<z.infer<typeof activity> | null>(null);
  const [reason, explain] = useState('');
  const [confirmed, confirm] = useState(false);
  const [checks, reconcile] = useState<z.infer<typeof result> | null>(null);
  const options = { gcTime: 0, retry: false, refetchOnWindowFocus: true, staleTime: 0 };
  const detail = useQuery({
    ...options,
    queryKey: ['grn', user?.id, 'note', id],
    enabled: !!id,
    queryFn: async ({ signal }) =>
      (await authorizedRequest(grnPath + '/' + id, z.object({ data: receiptDetail }), { signal }))
        .data,
  });
  const source = useQuery({
    ...options,
    queryKey: ['grn', user?.id, 'source', order],
    enabled: !!order,
    queryFn: async ({ signal }) =>
      (
        await authorizedRequest(grnPath + '/orders/' + order, z.object({ data: receiptSource }), {
          signal,
        })
      ).data,
  });
  const note = detail.data?.note,
    actions = detail.data?.actions ?? [];
  function reset() {
    report('');
    show(null);
    choose(false);
    edit('');
    explain('');
    confirm(false);
    reconcile(null);
    attempt.current = null;
  }
  async function run(work: () => Promise<void>) {
    if (busy) return;
    lock(true);
    report('');
    try {
      await work();
    } catch (error) {
      report(
        error instanceof ApiRequestError
          ? error.message
          : error instanceof RangeError
            ? 'Excel cannot preserve these values. Print an exact copy instead.'
            : 'Unable to finish. Retry unchanged to avoid duplicate delivery.',
      );
      if (error instanceof ApiRequestError && [401, 403].includes(error.status))
        void cache.invalidateQueries({ queryKey: ['receiving-access'] });
    } finally {
      lock(false);
    }
  }
  function save(action: string, extra: object = {}) {
    void run(async () => {
      const command = { action, ...(note ? { version: note.version } : {}), ...extra };
      const body = JSON.stringify([id, command]);
      if (attempt.current?.body !== body) attempt.current = { key: crypto.randomUUID(), body };
      const { data } = await authorizedRequest(
        grnPath + (id ? '/' + id + '/actions' : ''),
        z.object({ data: receipt }),
        { method: 'POST', body: { ...command, requestId: attempt.current.key } },
      );
      reset();
      select(data.id);
      await cache.invalidateQueries({ queryKey: ['grn', user?.id, 'note', data.id] });
      if (['post', 'reverse'].includes(action)) void cache.invalidateQueries({ queryKey: ['po'] });
    });
  }
  function evidence(kind: 'print' | 'excel' | 'history' | 'reconcile', before?: number) {
    void run(async () => {
      const url = grnPath + '/' + id;
      if (kind === 'history')
        show(
          (
            await authorizedRequest(
              url + '/history' + (before ? '?before=' + before : ''),
              z.object({ data: activity }),
            )
          ).data,
        );
      else if (kind === 'reconcile')
        reconcile(
          (
            await authorizedRequest(url + '/reconcile', z.object({ data: result }), {
              method: 'POST',
              body: {},
            })
          ).data,
        );
      else {
        const { data } = await authorizedRequest(url + '/export', z.object({ data: receipt }), {
          method: 'POST',
          body: {},
        });
        if (kind === 'print') print(data);
        else {
          const { receiptWorkbook } = await import('./workbook');
          const { downloadSheet } = await import('../../lib/single-sheet');
          downloadSheet(receiptWorkbook(data), data.number + '-v' + data.version + '.xlsx');
        }
      }
    });
  }
  return (
    <section className="space-y-4 [overflow-wrap:anywhere]" aria-label="Goods received">
      <PageHeader
        title="Goods received"
        description="Record accepted deliveries against approved orders. A different person checks and posts each delivery."
      />
      {id || order || choosing ? (
        <button
          className={button}
          disabled={busy}
          onClick={() => {
            reset();
            select('');
          }}
        >
          {order ? 'Cancel' : 'Back to deliveries'}
        </button>
      ) : (
        canPrepare && (
          <button className={primary} onClick={() => choose(true)}>
            Record delivery
          </button>
        )
      )}
      {message && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">
          {message}
        </p>
      )}
      {id && detail.isPending ? (
        <p role="status">Loading receipt…</p>
      ) : id && detail.isError ? (
        <button className={button} onClick={() => void detail.refetch()}>
          Receipt unavailable. Retry
        </button>
      ) : order ? (
        source.isPending ? (
          <p role="status">Checking quantities…</p>
        ) : source.isError ? (
          <button className={button} onClick={() => void source.refetch()}>
            Approved order unavailable. Retry
          </button>
        ) : (
          <Editor
            key={order}
            busy={busy || source.isFetching}
            original={note}
            source={source.data}
            onReload={() => void source.refetch()}
            onSave={(draft: ReceiptDraft) => save(note ? 'edit' : 'create', { draft })}
          />
        )
      ) : note ? (
        <>
          <ReceiptDocument note={note} />
          <fieldset disabled={busy || detail.isFetching} className="min-w-0 space-y-3">
            <div className="flex flex-wrap gap-2">
              {actions.includes('prepare') && (
                <button
                  className={button}
                  onClick={() => {
                    reset();
                    edit(note.order.orderId);
                  }}
                >
                  Edit draft
                </button>
              )}
              {actions.includes('submit') && (
                <button className={primary} onClick={() => save('submit')}>
                  Submit for review
                </button>
              )}
              {actions.includes('export') && (
                <>
                  <button className={button} onClick={() => evidence('print')}>
                    Print / Save PDF
                  </button>
                  <button className={button} onClick={() => evidence('excel')}>
                    Export Excel
                  </button>
                </>
              )}
              {actions.includes('audit') && (
                <button className={button} onClick={() => evidence('history')}>
                  View history
                </button>
              )}
              {actions.includes('reconcile') && (
                <button className={button} onClick={() => evidence('reconcile')}>
                  Reconcile stock
                </button>
              )}
            </div>
            {actions.includes('post') && 'totalCents' in note && (
              <Card title="Independent stock review">
                <label className="flex items-start gap-3 pb-3 text-sm">
                  <input
                    className="mt-1 size-5 shrink-0"
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => confirm(e.target.checked)}
                  />
                  I checked the accepted goods, tracking and warehouse. The discounted, tax-free
                  amounts qualify as stock costs for this version.
                </label>
                <button
                  className={primary}
                  disabled={!confirmed}
                  onClick={() => save('post', { confirmEligibleNet: true })}
                >
                  Approve and post stock
                </button>
              </Card>
            )}
            {(actions.includes('review') || actions.includes('reverse')) && (
              <Card
                title={
                  actions.includes('reverse')
                    ? 'Reverse an unused delivery'
                    : 'Request a correction'
                }
              >
                <label className="text-sm">
                  Reason
                  <textarea
                    className={field}
                    value={reason}
                    maxLength={500}
                    onChange={(e) => explain(e.target.value)}
                  />
                </label>
                {actions.includes('reverse') && (
                  <p className="py-2 text-sm">
                    Reversal removes the entire receipt from stock and restores the outstanding
                    quantities.
                  </p>
                )}
                <button
                  className={button + ' mt-2'}
                  disabled={!reason.trim()}
                  onClick={() =>
                    save(actions.includes('reverse') ? 'reverse' : 'return', { reason })
                  }
                >
                  {actions.includes('reverse') ? 'Reverse entire receipt' : 'Return for correction'}
                </button>
              </Card>
            )}
          </fieldset>
          {checks && (
            <p role="status" className="font-semibold">
              {checks.ok
                ? 'Reconciled · ' + checks.checkedLines + ' lines checked'
                : checks.issues.join(' · ')}
            </p>
          )}
          {events && (
            <Card title="Receipt history">
              {events.entries.map((e) => (
                <details key={e.note.version} className="py-2">
                  <summary className="cursor-pointer">
                    Version {e.note.version} · {e.note.status} · {localTime(e.note.changedAt)} EAT
                  </summary>
                  <p className="my-2 text-xs">
                    Actor {e.actor} · Audit {e.auditId}
                  </p>
                  <ReceiptDocument note={e.note} />
                </details>
              ))}
              {events.before && (
                <button
                  className={button}
                  onClick={() => evidence('history', events.before ?? undefined)}
                >
                  Earlier versions
                </button>
              )}
            </Card>
          )}
        </>
      ) : (
        <Directory
          key={String(choosing)}
          choosing={choosing}
          select={(value) => {
            reset();
            if (choosing) edit(value);
            else select(value);
          }}
        />
      )}
      {printing && <PrintReceipt note={printing} close={close} />}
    </section>
  );
}
