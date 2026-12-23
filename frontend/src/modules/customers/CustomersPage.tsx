import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  customerChoice,
  customerConflict,
  customerCreate,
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
  cancel,
  saved,
  open,
}: {
  cancel: () => void;
  saved: (customer: CustomerSummary) => void;
  open: (id: string) => void;
}) {
  const { authorizedRequest } = useAuth();
  const [requestId] = useState(() => crypto.randomUUID());
  const [name, setName] = useState('');
  const [type, setType] = useState('');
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
    setMatches([]);
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const parsed = customerCreate.safeParse({ name, type, requestId });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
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
      const result = await authorizedRequest('/customers', customerResponse, {
        method: 'POST',
        body: parsed.data,
      });
      saved(result.data);
    } catch (error) {
      const review = customerConflict.safeParse(
        error instanceof ApiRequestError && error.status === 409 ? error.details : null,
      );
      if (review.success) setMatches(review.data.matches);
      else setError(problem(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title="Create customer">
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
          A permanent customer number is assigned when you save.
        </p>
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
              Possible match. Review these customers before creating another record.
            </p>
            {matches.map((row) => (
              <div className="flex flex-wrap items-center justify-between gap-2" key={row.id}>
                <CustomerIdentity customer={row} />
                <span>{row.isActive ? 'Active' : 'Inactive'}</span>
                <button type="button" className={secondary} onClick={() => open(row.id)}>
                  View {row.customerNo}
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primary} disabled={busy || !!matches.length}>
            {busy ? 'Saving…' : 'Save customer'}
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
  id,
  close,
  select,
  busy,
}: {
  id: string;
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
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <Card
      title={
        <span ref={heading} tabIndex={-1}>
          Customer profile
        </span>
      }
      actions={
        <button className={secondary} disabled={busy} onClick={close}>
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
            {row.isActive && (
              <button className={primary} disabled={busy} onClick={() => select(row)}>
                Select customer
              </button>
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
  function saved(row: CustomerSummary) {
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
          panel !== 'new' && <Profile id={panel} close={close} select={select} busy={busy} />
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
