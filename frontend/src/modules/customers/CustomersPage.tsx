import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  customerChoice,
  customerConflict,
  customerCreate,
  customerEdit,
  type CustomerProfile,
  customerResponse,
  type CustomerSummary,
} from '@ims/shared';
import { Card, PageHeader } from '../../components/Card';
import { ApiRequestError } from '../../lib/api';
import { useAuth } from '../auth/auth-context';
import { canAccess } from '../auth/permissions';
import {
  CustomerDirectory,
  CustomerIdentity,
  input,
  primary,
  secondary,
} from './CustomerDirectory';

function problem(error: unknown) {
  if (error instanceof ApiRequestError) {
    if (error.status === 403) return 'Your access has changed. Ask an administrator for help.';
    if (error.status === 409)
      return 'The record has changed. Check the directory before trying again.';
    if (error.status === 400) return 'Check the customer details and try again.';
    if (error.status === 503)
      return 'Customer storage is unavailable. Ask an administrator to check setup.';
  }
  return 'Could not complete this request. Check the connection and try again.';
}

function CustomerForm({
  record,
  cancel,
  saved,
  open,
}: {
  cancel: () => void;
  record?: CustomerProfile;
  saved: (customer: CustomerProfile) => void;
  open: (id: string) => void;
}) {
  const { authorizedRequest } = useAuth();
  const [requestId] = useState(() => crypto.randomUUID());
  const [name, setName] = useState(record?.name ?? '');
  const [phone, setPhone] = useState(record?.phone ?? '');
  const [email, setEmail] = useState(record?.email ?? '');
  const [reviewed, setReviewed] = useState(false);
  const [contacts, setContacts] = useState(!!(record?.phone || record?.email));
  const [type, setType] = useState<string>(record?.type ?? '');
  const [error, setError] = useState('');
  const [matches, setMatches] = useState<CustomerSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  const review = useRef<HTMLDivElement>(null);
  useEffect(() => {
    first.current?.focus();
  }, []);
  useEffect(() => {
    if (matches.length) review.current?.focus();
  }, [matches]);
  function changed() {
    setError('');
    setReviewed(false);
    setMatches([]);
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || (matches.length && !reviewed)) return;
    const values = {
      name,
      email,
      phone,
      ...(reviewed ? { reviewed: matches.map(({ id, version }) => ({ id, version })) } : {}),
    };
    const parsed = record
      ? customerEdit.safeParse({ ...values, version: record.version })
      : customerCreate.safeParse({ ...values, type, requestId });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      if (issue?.path[0] === 'email' || issue?.path[0] === 'phone') setContacts(true);
      setError(
        issue?.path[0] === 'type'
          ? 'Choose Individual or Business.'
          : (issue?.message ?? 'Check the customer details.'),
      );
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await authorizedRequest(
        record ? '/customers/' + record.id : '/customers',
        customerResponse,
        {
          method: record ? 'PATCH' : 'POST',
          body: parsed.data,
        },
      );
      saved(result.data);
    } catch (error) {
      const review = customerConflict.safeParse(
        error instanceof ApiRequestError && error.status === 409 ? error.details : null,
      );
      if (review.success) {
        setReviewed(false);
        setMatches(review.data.matches);
      } else setError(problem(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title={record ? 'Edit customer' : 'Create customer'}>
      <form className="space-y-4" onSubmit={save} noValidate>
        <fieldset disabled={busy} className="grid min-w-0 gap-4 sm:grid-cols-2">
          <label className="min-w-0 text-sm font-medium">
            Customer name
            <input
              className={input}
              value={name}
              ref={first}
              required
              maxLength={160}
              onChange={(e) => {
                setName(e.target.value);
                changed();
              }}
            />
          </label>
          <label className="min-w-0 text-sm font-medium">
            Customer type
            <select
              className={input}
              disabled={!!record}
              value={type}
              required
              onChange={(e) => {
                setType(e.target.value);
                changed();
              }}
            >
              <option value="">Choose type</option>
              <option value="individual">Individual</option>
              <option value="business">Business</option>
            </select>
          </label>
        </fieldset>
        <p className="text-sm text-slate-600">
          {record
            ? record.customerNo + ' · Number and type are permanent.'
            : 'A permanent customer number is assigned when you save.'}
        </p>
        <details open={contacts} onToggle={(e) => setContacts(e.currentTarget.open)}>
          <summary className="cursor-pointer py-2 font-medium text-blue-800">
            Contact details (optional)
          </summary>
          <fieldset disabled={busy} className="grid min-w-0 gap-4 sm:grid-cols-2">
            <label className="min-w-0 text-sm font-medium">
              Phone
              <input
                className={input}
                type="tel"
                autoComplete="off"
                maxLength={40}
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  changed();
                }}
              />
            </label>
            <label className="min-w-0 text-sm font-medium">
              Email
              <input
                className={input}
                type="email"
                autoComplete="off"
                maxLength={254}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  changed();
                }}
              />
            </label>
          </fieldset>
        </details>
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        {matches.length > 0 && (
          <div
            ref={review}
            tabIndex={-1}
            className="space-y-3 rounded-lg bg-amber-50 p-4 text-sm text-amber-950"
          >
            <p role="alert">
              Possible match. Check the most recent matches by name, phone or email before saving.
            </p>
            {matches.map((row) => (
              <div className="flex flex-wrap items-center justify-between gap-2" key={row.id}>
                <CustomerIdentity customer={row} />
                <span>{row.isActive ? 'Active' : 'Inactive'}</span>
                <button
                  type="button"
                  disabled={busy}
                  className={secondary}
                  onClick={() => open(row.id)}
                >
                  View {row.customerNo}
                </button>
              </div>
            ))}
            <label className="flex gap-2 items-start py-2">
              <input
                className="mt-1"
                type="checkbox"
                checked={reviewed}
                disabled={busy}
                onChange={(e) => setReviewed(e.target.checked)}
              />
              I reviewed these matches. This is a different customer.
            </label>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            className={primary}
            disabled={busy || (!!matches.length && !reviewed)}
          >
            {busy ? 'Saving…' : record ? 'Save changes' : 'Save customer'}
          </button>
          <button type="button" className={secondary} onClick={cancel} disabled={busy}>
            Cancel
          </button>
        </div>
      </form>
    </Card>
  );
}

function Profile({
  saved,
  open,
  id,
  close,
  select,
  busy,
}: {
  id: string;
  saved: (row: CustomerProfile) => void;
  open: (id: string) => void;
  close: () => void;
  select: (row: CustomerSummary) => void;
  busy: boolean;
}) {
  const { authorizedRequest, user } = useAuth();
  const detail = useQuery({
    queryKey: ['customer', user?.id, id],
    queryFn: ({ signal }) => authorizedRequest('/customers/' + id, customerResponse, { signal }),
    retry: false,
    gcTime: 0,
  });
  const row = detail.data?.data;
  const [editing, setEditing] = useState<CustomerProfile | null>(null);
  const [pending, setPending] = useState<CustomerProfile | null>(null);
  const [changing, setChanging] = useState(false);
  const [error, setError] = useState('');
  const canEdit = !!user && canAccess(user, 'customers.update');
  const canRetire = !!user && canAccess(user, 'customers.deactivate');
  async function confirmStatus() {
    if (!pending || changing) return;
    setChanging(true);
    setError('');
    try {
      const result = await authorizedRequest('/customers/' + id + '/status', customerResponse, {
        method: 'PATCH',
        body: { version: pending.version, isActive: !pending.isActive },
      });
      saved(result.data);
    } catch (e) {
      setError(problem(e));
      void detail.refetch();
    } finally {
      setPending(null);
      setChanging(false);
    }
  }
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [editing, detail.isPending]);
  if (editing && canEdit && !detail.isError)
    return (
      <CustomerForm
        record={editing}
        open={open}
        cancel={() => setEditing(null)}
        saved={(result) => {
          setEditing(null);
          saved(result);
        }}
      />
    );
  return (
    <Card
      title={
        <span ref={heading} tabIndex={-1}>
          Customer profile
        </span>
      }
      actions={
        <button className={secondary} disabled={busy || changing} onClick={close}>
          Back to customers
        </button>
      }
    >
      {detail.isPending ? (
        <p role="status">Loading profile…</p>
      ) : detail.isError ? (
        <div role="alert">
          {problem(detail.error)}{' '}
          <button className={secondary} onClick={() => void detail.refetch()}>
            Retry
          </button>
        </div>
      ) : (
        row && (
          <div className="space-y-4 text-sm">
            <CustomerIdentity customer={row} />
            <p>{row.isActive ? 'Active' : 'Inactive · Unavailable for selection'}</p>
            {row.phone && <p className="break-all">Phone · {row.phone}</p>}
            {row.email && <p className="break-all">Email · {row.email}</p>}
            <details>
              <summary className="cursor-pointer py-2 font-medium text-blue-800">
                Record details
              </summary>
              <p>
                Created{' '}
                {new Date(row.createdAt).toLocaleDateString('en-KE', {
                  timeZone: 'Africa/Nairobi',
                })}
              </p>
              <p>
                Last updated{' '}
                {new Date(row.updatedAt).toLocaleDateString('en-KE', {
                  timeZone: 'Africa/Nairobi',
                })}
              </p>
            </details>
            {error && (
              <p role="alert" className="text-red-700">
                {error}
              </p>
            )}
            {pending && canRetire ? (
              <div className="space-y-3 rounded-lg bg-amber-50 p-4">
                <p role="alert">
                  {pending.isActive
                    ? 'Deactivate this customer? They will stay in history and cannot be selected.'
                    : 'Reactivate this customer for selection?'}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    disabled={changing}
                    className={primary}
                    onClick={() => void confirmStatus()}
                  >
                    {pending.isActive ? 'Confirm deactivation' : 'Confirm reactivation'}
                  </button>
                  <button
                    disabled={changing}
                    className={secondary}
                    onClick={() => setPending(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {row.isActive && (
                  <button className={primary} disabled={busy} onClick={() => select(row)}>
                    Select customer
                  </button>
                )}
                {canEdit && (
                  <button
                    disabled={busy}
                    className={secondary}
                    onClick={() => {
                      setError('');
                      setEditing(row);
                    }}
                  >
                    Edit customer
                  </button>
                )}
                {canRetire && (
                  <button
                    disabled={busy}
                    className={secondary}
                    onClick={() => {
                      setError('');
                      setPending(row);
                    }}
                  >
                    {row.isActive ? 'Deactivate' : 'Reactivate'}
                  </button>
                )}
              </div>
            )}
          </div>
        )
      )}
    </Card>
  );
}

export default function CustomersPage() {
  const { authorizedRequest, user } = useAuth();
  const cache = useQueryClient();
  const [panel, setPanel] = useState<string | null>(null);
  const [selected, setSelected] = useState<CustomerSummary | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const canCreate = !!user && canAccess(user, 'customers.create');
  function open(id: string) {
    if (!panel) previous.current = document.activeElement as HTMLElement;
    setError('');
    setNotice('');
    setPanel(id);
  }
  function close() {
    setPanel(null);
    setError('');
    setNotice('');
    requestAnimationFrame(() => previous.current?.focus());
  }
  function saved(row: CustomerProfile) {
    cache.setQueryData(['customer', user?.id, row.id], { data: row, meta: {} });
    void cache.invalidateQueries({ queryKey: ['customers'] });
    setSelected(null);
    open(row.id);
    setNotice('Customer saved.');
  }
  async function select(row: CustomerSummary) {
    if (busy) return;
    setBusy(true);
    setSelected(null);
    setError('');
    setNotice('');
    try {
      const current = await authorizedRequest(
        '/customers/' + row.id + '/selection',
        customerChoice,
      );
      if (current.data.version !== row.version)
        throw new ApiRequestError(409, 'CONFLICT', 'Changed');
      setSelected(current.data);
      setPanel(null);
    } catch (e) {
      setError(problem(e));
      void cache.invalidateQueries({ queryKey: ['customer'] });
      void cache.invalidateQueries({ queryKey: ['customers'] });
    } finally {
      setBusy(false);
      top.current?.focus();
    }
  }
  return (
    <div>
      <PageHeader
        title="Customers"
        description="Find an individual or business and check their details before selecting."
      />
      <div ref={top} tabIndex={-1} className="space-y-4">
        {notice && (
          <p role="status" className="text-sm font-medium text-green-800">
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        {selected && !panel && (
          <Card
            title="Selected customer"
            actions={
              <button className={secondary} onClick={() => setSelected(null)}>
                Clear selection
              </button>
            }
          >
            <CustomerIdentity customer={selected} />
            <p className="mt-2 text-sm text-slate-600">
              Selected for this page only. No transaction has been created.
            </p>
          </Card>
        )}
        {panel === 'new' && canCreate ? (
          <CustomerForm cancel={close} saved={saved} open={open} />
        ) : (
          panel &&
          panel !== 'new' && (
            <Profile
              key={panel}
              id={panel}
              saved={saved}
              open={open}
              close={close}
              select={select}
              busy={busy}
            />
          )
        )}
        <div hidden={!!panel}>
          <CustomerDirectory
            open={open}
            create={canCreate ? () => open('new') : undefined}
            select={select}
            busy={busy}
          />
        </div>
      </div>
    </div>
  );
}
