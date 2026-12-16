import { CatalogEmpty, CatalogSearch } from '../../../components/CatalogControls';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { supplierCreateSchema, supplierUpdateSchema } from '@ims/shared';
import { Card, PageHeader } from '../../../components/Card';
import { StatusBadge } from '../../../components/StatusBadge';
import { useAuth } from '../../auth/auth-context';
import { canAccess } from '../../auth/permissions';
import {
  createSupplier,
  findDuplicates,
  getSupplier,
  listActivity,
  listSuppliers,
  updateSupplier,
  type Supplier,
} from '../api/suppliers';

const blank = () => ({
  name: '',
  legalName: '',
  contactName: '',
  email: '',
  phone: '',
  address: '',
  kraPin: '',
  supportedCurrencies: 'KES, USD',
  paymentTermsDays: '0',
  notes: '',
});
export function SuppliersPage() {
  const { user, authorizedRequest } = useAuth();
  const client = useQueryClient();
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('active');
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors.at(-1);
  const [draft, setDraft] = useState(blank());
  const [editing, setEditing] = useState<Supplier | 'new' | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [activityCursor, setActivityCursor] = useState<string | undefined>();
  const canCreate = Boolean(user && canAccess(user, 'suppliers.create'));
  const canUpdate = Boolean(user && canAccess(user, 'suppliers.update'));
  const list = useQuery({
    queryKey: ['suppliers', search, status, cursor],
    queryFn: ({ signal }) =>
      listSuppliers(authorizedRequest, { q: search, status, cursor, signal }),
    retry: false,
  });
  const detail = useQuery({
    queryKey: ['supplier', selectedId],
    queryFn: () => getSupplier(authorizedRequest, selectedId!),
    enabled: Boolean(selectedId),
    retry: false,
  });
  const activity = useQuery({
    queryKey: ['supplier-activity', selectedId, activityCursor],
    queryFn: () => listActivity(authorizedRequest, selectedId!, activityCursor),
    enabled: Boolean(selectedId),
    retry: false,
  });
  const duplicates = useQuery({
    queryKey: [
      'supplier-duplicates',
      draft.name,
      draft.email,
      draft.phone,
      draft.kraPin,
      editing === 'new' ? '' : editing?.id,
    ],
    queryFn: () =>
      findDuplicates(authorizedRequest, draft, editing === 'new' ? undefined : editing?.id),
    enabled: Boolean(editing && (draft.name || draft.email || draft.phone || draft.kraPin)),
    retry: false,
  });
  function open(record: Supplier | 'new') {
    setEditing(record);
    setDraft(
      record === 'new'
        ? blank()
        : {
            name: record.name,
            legalName: record.legalName ?? '',
            contactName: record.contactName ?? '',
            email: record.email ?? '',
            phone: record.phone ?? '',
            address: record.address ?? '',
            kraPin: record.kraPin ?? '',
            supportedCurrencies: record.supportedCurrencies.join(', '),
            paymentTermsDays: String(record.paymentTermsDays),
            notes: record.notes ?? '',
          },
    );
    setError('');
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!editing || busy) return;
    setBusy(true);
    setError('');
    const values = {
      ...draft,
      kraPin: editing === 'new' && !draft.kraPin.trim() ? undefined : draft.kraPin,
      supportedCurrencies: draft.supportedCurrencies
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean),
      paymentTermsDays: Number(draft.paymentTermsDays),
    };
    try {
      if (editing === 'new') {
        const parsed = supplierCreateSchema.safeParse(values);
        if (!parsed.success)
          throw new Error(parsed.error.issues[0]?.message ?? 'Check the supplier details.');
        await createSupplier(authorizedRequest, parsed.data);
      } else {
        const parsed = supplierUpdateSchema.safeParse({ ...values, isActive: editing.isActive });
        if (!parsed.success)
          throw new Error(parsed.error.issues[0]?.message ?? 'Check the supplier details.');
        await updateSupplier(authorizedRequest, editing.id, parsed.data);
      }
      setEditing(null);
      setNotice('Supplier saved.');
      await client.invalidateQueries({ queryKey: ['suppliers'] });
      if (selectedId) {
        await client.invalidateQueries({ queryKey: ['supplier', selectedId] });
        await client.invalidateQueries({ queryKey: ['supplier-activity', selectedId] });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save supplier.');
    } finally {
      setBusy(false);
    }
  }
  async function toggleActive(supplier: Supplier) {
    const action = supplier.isActive ? 'deactivate' : 'reactivate';
    if (!window.confirm(`Are you sure you want to ${action} ${supplier.name}?`)) return;
    try {
      await updateSupplier(authorizedRequest, supplier.id, { isActive: !supplier.isActive });
      setNotice(`Supplier ${action}d.`);
      await client.invalidateQueries({ queryKey: ['suppliers'] });
      await client.invalidateQueries({ queryKey: ['supplier', supplier.id] });
      await client.invalidateQueries({ queryKey: ['supplier-activity', supplier.id] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not ${action} supplier.`);
    }
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageHeader
          title="Suppliers"
          description="Manage supplier contacts and purchasing terms."
        />
        {canCreate && (
          <button
            onClick={() => open('new')}
            className="mb-5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white"
          >
            Create supplier
          </button>
        )}
      </div>
      {notice && (
        <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">
          {notice}
        </p>
      )}
      {error && !editing && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
          {error}
        </p>
      )}
      {editing && (
        <Card title={editing === 'new' ? 'Create supplier' : `Edit ${editing.name}`}>
          <form
            onSubmit={(e) => void save(e)}
            className="grid gap-3 sm:grid-cols-2"
            aria-label="Supplier form"
          >
            {(
              [
                'name',
                'legalName',
                'contactName',
                'email',
                'phone',
                'kraPin',
                'supportedCurrencies',
                'paymentTermsDays',
              ] as const
            ).map((key) => (
              <label key={key} className="text-sm font-medium capitalize text-slate-700">
                {key === 'kraPin' ? 'KRA PIN' : key.replace(/[A-Z]/g, (c) => ` ${c}`).trim()}
                <input
                  required={key === 'name' || key === 'supportedCurrencies'}
                  type={key === 'email' ? 'email' : 'text'}
                  value={draft[key]}
                  onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </label>
            ))}
            <label className="text-sm font-medium text-slate-700 sm:col-span-2">
              Address
              <textarea
                value={draft.address}
                onChange={(e) => setDraft({ ...draft, address: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                rows={2}
              />
            </label>
            <label className="text-sm font-medium text-slate-700 sm:col-span-2">
              Notes
              <textarea
                value={draft.notes}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                rows={2}
              />
            </label>
            {duplicates.data?.length ? (
              <div role="status" className="sm:col-span-2 rounded bg-amber-50 p-3 text-sm">
                Possible matches:{' '}
                {duplicates.data.map((d) => `${d.supplierNo} ${d.name}`).join('; ')}. Review these
                records before saving.
              </div>
            ) : null}
            {error && (
              <p role="alert" className="sm:col-span-2 text-sm text-red-700">
                {error}
              </p>
            )}
            <div className="flex gap-2 sm:col-span-2">
              <button
                disabled={busy}
                className="rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-50"
              >
                {busy ? 'Saving…' : 'Save supplier'}
              </button>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded border px-4 py-2"
              >
                Cancel
              </button>
            </div>
          </form>
        </Card>
      )}
      <Card>
        <form
          className="mb-4 flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setSearch(q.trim());
            setCursors([]);
          }}
        >
          <CatalogSearch label="suppliers" value={q} onChange={setQ} hint="Name or KRA PIN" />
          <label className="text-sm">
            Status
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setCursors([]);
              }}
              className="mt-1 rounded border bg-white px-3 py-2"
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="all">All</option>
            </select>
          </label>
          <button className="rounded border px-4 py-2">Search</button>
        </form>
        {list.isPending ? (
          <p role="status" className="py-8 text-center">
            Loading suppliers…
          </p>
        ) : list.isError ? (
          <p role="alert" className="py-8 text-center">
            Could not load suppliers.{' '}
            <button onClick={() => void list.refetch()} className="underline">
              Retry
            </button>
          </p>
        ) : !list.data?.data.length ? (
          <CatalogEmpty
            label="suppliers"
            canCreate={canCreate}
            filtered={Boolean(search || status !== 'all' || cursor)}
            clear={() => {
              setQ('');
              setSearch('');
              setStatus('all');
              setCursors([]);
            }}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[650px] text-left text-sm">
              <thead>
                <tr className="border-b text-xs uppercase text-slate-500">
                  <th scope="col" className="p-2">
                    Supplier
                  </th>
                  <th scope="col" className="p-2">
                    Contact
                  </th>
                  <th scope="col" className="p-2">
                    Currencies
                  </th>
                  <th scope="col" className="p-2">
                    Status
                  </th>
                  <th scope="col" className="p-2">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.data.data.map((s) => (
                  <tr key={s.id} className="border-b">
                    <td className="p-2">
                      <button
                        className="text-left font-medium text-blue-700 underline"
                        onClick={() => {
                          setSelectedId(s.id);
                          setActivityCursor(undefined);
                        }}
                      >
                        {s.name}
                      </button>
                      <div className="text-xs text-slate-500">{s.supplierNo}</div>
                    </td>
                    <td className="p-2">{s.email ?? s.phone ?? '—'}</td>
                    <td className="p-2">{s.supportedCurrencies.join(', ')}</td>
                    <td className="p-2">
                      <StatusBadge tone={s.isActive ? 'success' : 'neutral'}>
                        {s.isActive ? 'Active' : 'Inactive'}
                      </StatusBadge>
                    </td>
                    <td className="p-2">
                      {canUpdate && (
                        <div className="flex gap-3">
                          <button onClick={() => open(s)} className="underline">
                            Edit
                          </button>
                          <button onClick={() => void toggleActive(s)} className="underline">
                            {s.isActive ? 'Deactivate' : 'Reactivate'}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-2 items-center justify-between border-t pt-3 text-sm">
          <span>Page {cursors.length + 1} · Sorted by name</span>
          <div className="flex gap-2">
            <button
              disabled={!cursor || list.isFetching}
              onClick={() => setCursors(cursors.slice(0, -1))}
              className="rounded border px-3 py-1 disabled:opacity-40"
            >
              Previous
            </button>
            <button
              disabled={!list.data?.meta.nextCursor || list.isFetching}
              onClick={() => {
                const next = list.data?.meta.nextCursor;
                if (next) setCursors([...cursors, next]);
              }}
              className="rounded border px-3 py-1 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </Card>
      {selectedId && (
        <Card
          title={detail.data?.name ?? 'Supplier details'}
          actions={
            <button onClick={() => setSelectedId(null)} className="underline">
              Close
            </button>
          }
        >
          {detail.isPending ? (
            <p role="status">Loading supplier…</p>
          ) : detail.isError ? (
            <p role="alert">Could not load supplier details.</p>
          ) : (
            detail.data && (
              <div className="space-y-3 text-sm">
                <p>
                  {detail.data.supplierNo} · {detail.data.isActive ? 'Active' : 'Inactive'}
                </p>
                <p>
                  {detail.data.legalName ?? ''} {detail.data.email ?? ''} {detail.data.phone ?? ''}
                </p>
                <p>{detail.data.address ?? ''}</p>
                <p>KRA PIN: {detail.data.kraPin ?? '—'}</p>
                <p>
                  Payment terms: {detail.data.paymentTermsDays} days ·{' '}
                  {detail.data.supportedCurrencies.join(', ')}
                </p>
                <p>{detail.data.notes ?? ''}</p>
                <h3 className="font-semibold">Activity</h3>
                {activity.isPending ? (
                  <p role="status">Loading activity…</p>
                ) : activity.isError ? (
                  <p role="alert">
                    Could not load activity.{' '}
                    <button onClick={() => void activity.refetch()} className="underline">
                      Retry
                    </button>
                  </p>
                ) : activity.data?.data.length ? (
                  activity.data.data.map((event) => (
                    <p key={event.id} className="border-t py-2">
                      {new Date(event.at).toLocaleString()} · {event.action} ·{' '}
                      {event.actorId ?? 'System'}
                    </p>
                  ))
                ) : (
                  <p>No activity recorded.</p>
                )}
                <div className="flex gap-2">
                  <button
                    disabled={!activityCursor || activity.isFetching}
                    onClick={() => setActivityCursor(undefined)}
                    className="rounded border px-3 py-1 disabled:opacity-40"
                  >
                    First activity page
                  </button>
                  <button
                    disabled={!activity.data?.meta.nextCursor || activity.isFetching}
                    onClick={() => setActivityCursor(activity.data?.meta.nextCursor ?? undefined)}
                    className="rounded border px-3 py-1 disabled:opacity-40"
                  >
                    Older activity
                  </button>
                </div>
              </div>
            )
          )}
        </Card>
      )}
    </div>
  );
}
