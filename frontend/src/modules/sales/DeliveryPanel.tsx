import { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { ExperienceDetails } from '../../components/Experience';
import {
  commercialRights as grant,
  deliveryLatest,
  deliveryProposal,
  deliveryReadiness,
  deliveryResponse,
  plannedBase,
  type DeliveryContent,
  type DeliveryNote,
  type DeliveryPlan,
  type PickingPreview,
  type z,
} from '@ims/shared';
import { useAuth } from '../auth/auth-context';
import { ApiRequestError } from '../../lib/api';
import { downloadSheet } from '../../lib/single-sheet';
import { Card } from '../../components/Card';
import { field, primary, secondary } from './display';
import { PrintCopy } from './DraftDocument';

const warning =
  'Draft only. No stock reserved or issued. Do not dispatch goods or use as an invoice.';
const date = (s: string) =>
  new Date(s).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' }) + ' EAT';

function Summary({ content }: { content: DeliveryContent }) {
  return (
    <div className="space-y-3">
      <p className="font-semibold">
        {content.number} · {content.customer.name} · {content.warehouse}
      </p>
      <p className="rounded-lg bg-amber-50 p-3 font-medium text-amber-950">{warning}</p>
      <ol className="divide-y divide-slate-200">
        {content.lines.map((l) => (
          <li key={l.line} className="break-inside-avoid py-3">
            <p className="font-semibold">
              {l.line}. {l.name} · {l.sku}
            </p>
            <p>
              Planned {l.planned} {l.unit} · {l.plannedBase} {l.baseUnit} in stock units
            </p>
            <p>
              Ordered {l.quantity} {l.unit} · Left if issued {l.remaining} {l.baseUnit}
            </p>
            <p className="text-slate-600">
              1 {l.unit} = {l.factor} {l.baseUnit}
            </p>
            {l.batches.map((b, i) => (
              <p key={i}>
                Batch {b.batch} · {b.quantity} {l.baseUnit}
              </p>
            ))}
            {!!l.serials.length && <p>Serials · {l.serials.join(', ')}</p>}
          </li>
        ))}
      </ol>
      {content.evidence === 'unavailable' ? (
        <p>Posted delivery history unavailable. The full order remains outstanding.</p>
      ) : (
        <p>Earlier issues are included. This draft has no effect until posted.</p>
      )}
    </div>
  );
}

function Note({ note }: { note: DeliveryNote }) {
  return (
    <article className="space-y-2 [overflow-wrap:anywhere]">
      <h3 className="text-lg font-bold">Draft delivery note · {note.number}</h3>
      <p>
        Revision {note.version} · {date(note.savedAt)}
      </p>
      <Summary content={note.content} />
    </article>
  );
}

function inputs(order: PickingPreview, note: DeliveryNote | null) {
  return order.lines.map((l, i) => ({
    quantity:
      note?.content.lines[i]?.planned ??
      (l.delivered === null || l.delivered === '0'
        ? l.quantity
        : l.outstanding === '0'
          ? '0'
          : l.unit === l.baseUnit
            ? l.outstanding
            : ''),
    serials: note?.content.lines[i]?.serials.join('\n') ?? '',
  }));
}

type Proposal = z.infer<typeof deliveryProposal>;
function Editor({
  order,
  note,
  busy,
  run,
  close,
  saved,
  path,
}: {
  order: PickingPreview;
  note: DeliveryNote | null;
  busy: boolean;
  run: (job: () => Promise<void>) => Promise<void>;
  close: () => void;
  saved: (n: DeliveryNote) => void;
  path: string;
}) {
  const { authorizedRequest } = useAuth();
  const [entries, set] = useState(() => inputs(order, note));
  const [proposal, review] = useState<(Proposal & { requestId: string }) | null>(null);
  const plan: DeliveryPlan = {
    version: note?.version ?? 0,
    lines: entries.map((e, i) => ({
      line: i + 1,
      quantity: e.quantity.trim(),
      serials: e.serials
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean),
    })),
  };
  async function submit() {
    if (!proposal) {
      const checked = await authorizedRequest(path + '/preview', deliveryProposal, {
        method: 'POST',
        body: plan,
      });
      review({ ...checked, requestId: crypto.randomUUID() });
    } else {
      const reply = await authorizedRequest(path + '/save', deliveryResponse, {
        method: 'POST',
        body: { ...plan, binding: proposal.binding, requestId: proposal.requestId },
      });
      saved(reply.data);
    }
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void run(submit);
      }}
    >
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <legend className="mb-2 text-lg font-bold">
          {proposal
            ? 'Review delivery quantities'
            : note
              ? 'Revise delivery draft'
              : 'Prepare delivery draft'}
        </legend>
        {proposal ? (
          <Summary content={proposal.data} />
        ) : (
          <>
            <p>
              {order.number} · {order.customer.name} · {order.warehouse}
            </p>
            <p>
              Use the outstanding quantities for a full draft. Reduce them for a partial delivery or
              enter 0 to skip a line. Use whole packs and whole serialized units.
            </p>
            {order.lines.map((l, i) => {
              const entry = entries[i]!;
              const base = plannedBase(entry.quantity, l);
              const change = (patch: Partial<typeof entry>) =>
                set(entries.map((e, j) => (i === j ? { ...entry, ...patch } : e)));
              return (
                <div className="space-y-2 border-t border-slate-200 pt-3" key={i}>
                  <p className="font-semibold">
                    {i + 1}. {l.name} · {l.sku}
                  </p>
                  <p>
                    Ordered {l.quantity} {l.unit} · Still needed {l.outstanding} {l.baseUnit} ·
                    Warehouse available {l.available} {l.baseUnit}
                  </p>
                  <ExperienceDetails title={'Quantity breakdown · ' + l.sku}>
                    <p>
                      At confirmation, 1 {l.unit} = {l.factor} {l.baseUnit}
                    </p>
                    <p>
                      Warehouse stock {l.onHand} {l.baseUnit} · Already reserved {l.reserved}{' '}
                      {l.baseUnit}
                    </p>
                  </ExperienceDetails>
                  <label className="block max-w-sm">
                    Plan line {i + 1} ({l.unit})
                    <input
                      required
                      className={field}
                      value={entry.quantity}
                      maxLength={80}
                      inputMode="decimal"
                      aria-invalid={base === null}
                      aria-describedby={'base-' + i}
                      onChange={(e) => change({ quantity: e.target.value })}
                    />
                  </label>
                  <p id={'base-' + i} className={base === null ? 'text-red-800' : 'text-slate-700'}>
                    {base === null
                      ? 'Check the quantity and whole pack requirement.'
                      : 'Planned base quantity ' + base + ' ' + l.baseUnit}
                  </p>
                  {l.trackBatch && <p>Review the warehouse batches in FIFO order before saving.</p>}
                  {l.trackSerial && (
                    <label className="block">
                      Serial numbers for line {i + 1} (one per line)
                      <textarea
                        className={field}
                        value={entry.serials}
                        onChange={(e) => change({ serials: e.target.value })}
                      />
                    </label>
                  )}
                </div>
              );
            })}
            <p className="text-amber-950">{warning}</p>
          </>
        )}
        <div className="flex flex-wrap gap-2">
          <button className={primary}>
            {proposal ? 'Save delivery draft' : 'Review quantities'}
          </button>
          {proposal && (
            <button type="button" className={secondary} onClick={() => review(null)}>
              Change quantities
            </button>
          )}
          <button type="button" className={secondary} onClick={close}>
            Cancel
          </button>
        </div>
      </fieldset>
    </form>
  );
}

export function DeliveryPanel({ id, order }: { id: string; order?: PickingPreview }) {
  const { authorizedRequest, user } = useAuth();
  const can = (permission: string) => user?.permissions.includes(permission);
  const path = '/sales/reviews/deliveries/' + id;
  const [editing, edit] = useState(false);
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const [message, report] = useState<{ version: number; text: string } | null>(null);
  const [blocked, block] = useState(false);
  const [history, show] = useState<DeliveryNote | null>(null);
  const [print, copy] = useState<DeliveryNote | null>(null);
  const done = useCallback(() => copy(null), []);
  const latest = useQuery({
    queryKey: ['delivery-note', user?.id, id],
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: !editing,
    refetchOnReconnect: !editing,
    queryFn: ({ signal }) => authorizedRequest(path, deliveryLatest, { signal }),
  });
  const note = latest.data?.data ?? null;
  function reset() {
    show(null);
    edit(false);
    fail('');
    report(null);
    block(false);
  }
  async function run(job: () => Promise<void>) {
    wait(true);
    fail('');
    report(null);
    try {
      await job();
    } catch (e) {
      if (e instanceof ApiRequestError && [401, 403, 404].includes(e.status)) {
        block(true);
        copy(null);
        show(null);
        edit(false);
      } else
        fail(
          e instanceof RangeError
            ? 'Spreadsheet precision or cell limits exceeded. Use the saved draft.'
            : e instanceof ApiRequestError && [400, 409].includes(e.status)
              ? e.message
              : 'Delivery request could not be verified. Retry or reload the draft.',
        );
    } finally {
      wait(false);
    }
  }
  function saved(n: DeliveryNote) {
    reset();
    report({ version: n.version, text: 'Saved ' + n.number + ' · Revision ' + n.version });
    void latest.refetch();
  }
  async function check(version: number) {
    const { data } = await authorizedRequest(path + '/check', deliveryReadiness, {
      method: 'POST',
      body: { version },
    });
    report({
      version: data.version,
      text:
        'Independent check passed for revision ' +
        data.version +
        ' at ' +
        date(data.checkedAt) +
        '. Posting remains disabled.',
    });
  }
  async function output(version: number, format: 'print' | 'excel') {
    const { data } = await authorizedRequest(path + '/copy', deliveryResponse, {
      method: 'POST',
      body: { version, format },
    });
    if (format === 'print') copy(data);
    else {
      const { deliveryWorkbook } = await import('./delivery-workbook');
      downloadSheet(deliveryWorkbook(data), data.number + '-draft-v' + data.version + '.xlsx');
    }
  }
  async function revision(version: number) {
    const { data } = await authorizedRequest(path + '/revisions/' + version, deliveryResponse);
    show(data);
  }
  const reload = (
    <button
      disabled={busy}
      className={secondary}
      onClick={() => {
        reset();
        void latest.refetch();
      }}
    >
      Reload draft
    </button>
  );
  if (blocked || latest.isError)
    return (
      <Card>
        <p role="alert">Draft unavailable. Check your permissions and warehouse assignment.</p>
        {reload}
      </Card>
    );
  if (latest.isFetching || !latest.data) return <p role="status">Loading delivery draft…</p>;
  return (
    <Card title="Delivery preparation">
      <div className="space-y-3">
        {editing && order ? (
          <Editor
            order={order}
            note={note}
            path={path}
            busy={busy}
            run={run}
            saved={saved}
            close={reset}
          />
        ) : (
          <>
            {note ? (
              <Note note={history ?? note} />
            ) : (
              <p>
                {order?.progress === 'Fully delivered'
                  ? 'All order lines have been delivered.'
                  : 'No draft prepared for this order.'}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {order &&
                order.progress !== 'Fully delivered' &&
                !history &&
                can(note ? grant.deliveryEdit : grant.deliveryCreate) && (
                  <button
                    disabled={busy}
                    className={primary}
                    onClick={() => {
                      reset();
                      edit(true);
                    }}
                  >
                    {note ? 'Edit delivery draft' : 'Prepare delivery'}
                  </button>
                )}
              {note && !history && (
                <>
                  {can(grant.deliveryCheck) && (
                    <button
                      className={secondary}
                      disabled={busy}
                      onClick={() => void run(() => check(note.version))}
                    >
                      Check readiness independently
                    </button>
                  )}
                  {can(grant.deliveryPrint) && (
                    <button
                      className={secondary}
                      disabled={busy}
                      onClick={() => void run(() => output(note.version, 'print'))}
                    >
                      Print draft
                    </button>
                  )}
                  {can(grant.deliveryExport) && (
                    <button
                      className={secondary}
                      disabled={busy}
                      onClick={() => void run(() => output(note.version, 'excel'))}
                    >
                      Export draft Excel
                    </button>
                  )}
                </>
              )}
              {note && (history ?? note).version > 1 && (
                <button
                  className={secondary}
                  disabled={busy}
                  onClick={() => void run(() => revision((history ?? note).version - 1))}
                >
                  Previous revision
                </button>
              )}
              {history && (
                <button
                  className={secondary}
                  disabled={busy}
                  onClick={() => {
                    reset();
                    void latest.refetch();
                  }}
                >
                  Latest revision
                </button>
              )}
            </div>
            {history && <p>Historical revision · read only</p>}
          </>
        )}
        {busy && <p role="status">Checking delivery…</p>}
        {message && message.version === note?.version && !history && (
          <p role="status">{message.text}</p>
        )}
        {error && (
          <div role="alert">
            <p className="text-red-800">{error}</p>
            {reload}
          </div>
        )}
        {print &&
          createPortal(
            <PrintCopy close={done}>
              <h1>Inventory inc</h1>
              <Note note={print} />
            </PrintCopy>,
            document.body,
          )}
      </div>
    </Card>
  );
}
