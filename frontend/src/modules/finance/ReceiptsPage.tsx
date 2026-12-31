import { Account } from './Account';
import { settlementEvidence, kesText } from '@ims/shared';
import { ExperienceDetails } from '../../components/Experience';
import { localTime } from '../reports/metrics';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  settlementOptions,
  settlementWarning,
  type SettlementOptions,
  type SettlementScope,
} from '@ims/shared';
import { Card, PageHeader } from '../../components/Card';
import { useAuth } from '../auth/auth-context';
import { useHealth } from '../dashboard/hooks/useHealth';
import { field, primary, secondary } from '../sales/display';

const endpoint = '/sales/reviews/settlement';
export default function ReceiptsPage() {
  const { user, authorizedRequest } = useAuth();
  const health = useHealth();
  const identity = [user?.id, ...(user?.permissions ?? [])].join('/');
  const trial = health.data?.app.environment === 'test';
  const list = useQuery({
    queryKey: ['settlement-options', identity],
    enabled: trial,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) =>
      authorizedRequest(endpoint + '/options', settlementOptions, {
        signal,
        method: 'POST',
        body: {},
      }),
  });
  return (
    <div className="space-y-4 print:hidden">
      <PageHeader title="Customer receipts" description={settlementWarning} />
      {health.isPending ? (
        <p role="status">Checking the environment…</p>
      ) : !trial ? (
        <p role="alert">Available only in the isolated trial.</p>
      ) : list.isError ? (
        <p role="alert">
          Could not verify account access.{' '}
          <button className={secondary} onClick={() => void list.refetch()}>
            Retry
          </button>
        </p>
      ) : list.isPending ? (
        <p role="status">Checking assigned customers…</p>
      ) : (
        <Selection key={identity + JSON.stringify(list.data)} options={list.data} />
      )}
    </div>
  );
}
function Selection({ options }: { options: SettlementOptions }) {
  const [search, filter] = useState('');
  const [site, setSite] = useState(options.sites.length === 1 ? options.sites[0]!.id : '');
  const [customerId, setCustomer] = useState('');
  const [scope, open] = useState<SettlementScope>();
  const customers = options.customers.filter((c) =>
    (c.customerNo + ' ' + c.name).toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <>
      <Card title="Choose an account">
        <form
          className="grid min-w-0 gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (site && customerId) open({ site, customerId });
          }}
        >
          <label className="min-w-0">
            Warehouse
            <select
              required
              className={field}
              value={site}
              onChange={(e) => {
                open(undefined);
                setSite(e.target.value);
              }}
            >
              <option value="">Choose a warehouse</option>
              {options.sites.map((w) => (
                <option value={w.id} key={w.id}>
                  {w.name} · {w.code}
                </option>
              ))}
            </select>
          </label>
          <label className="min-w-0">
            Find a customer
            <input
              type="search"
              className={field}
              value={search}
              placeholder="Name or customer number"
              onChange={(e) => {
                open(undefined);
                setCustomer('');
                filter(e.target.value);
              }}
            />
          </label>
          <label className="min-w-0">
            Customer
            <select
              required
              className={field}
              value={customerId}
              onChange={(e) => {
                open(undefined);
                setCustomer(e.target.value);
              }}
            >
              <option value="">Choose a customer</option>
              {customers.map((c) => (
                <option value={c.id} key={c.id}>
                  {c.name} · {c.customerNo}
                  {!c.isActive ? ' · Inactive' : ''}
                </option>
              ))}
            </select>
          </label>
          <button className={primary + ' self-end'} disabled={!site || !customerId}>
            View account
          </button>
          {!customers.length && (
            <p role="status">No matching customers. Clear the search or check your assignments.</p>
          )}
        </form>
      </Card>
      {scope && (
        <>
          <Account key={scope.site + scope.customerId} scope={scope} today={options.today} />
          <Documents scope={scope} />
        </>
      )}
    </>
  );
}

function Documents({ scope }: { scope: SettlementScope }) {
  const { user, authorizedRequest } = useAuth();
  const list = useQuery({
    queryKey: ['settlement-documents', user?.id, user?.permissions, scope],
    retry: false,
    staleTime: 0,
    gcTime: 0,
    queryFn: ({ signal }) =>
      authorizedRequest(endpoint + '/documents', settlementEvidence, {
        signal,
        method: 'POST',
        body: scope,
      }),
  });
  if (list.isError)
    return (
      <p role="alert">
        Unable to verify the complete account. Check access and records.{' '}
        <button className={secondary} onClick={() => void list.refetch()}>
          Retry
        </button>
      </p>
    );
  if (list.isPending || list.isFetching) return <p role="status">Verifying accepted documents…</p>;
  const { customer, warehouse, documents } = list.data;
  return (
    <Card
      title={customer.name + ' · ' + warehouse.name}
      actions={
        <button className={secondary} onClick={() => void list.refetch()}>
          Refresh records
        </button>
      }
    >
      <p>Original invoice and credit amounts. Open payments for outstanding balances.</p>
      {!documents.length ? (
        <p role="status">No accepted invoices at this warehouse.</p>
      ) : (
        <ul className="divide-y divide-slate-200">
          {documents.map((d) => (
            <li key={d.number} className="py-3 text-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <strong>
                  {d.invoice ? 'Credit note' : 'Invoice'} · {d.number}
                </strong>
                <span>KES {kesText(d.cents)}</span>
              </div>
              {d.invoice && <p>Against {d.invoice}</p>}
              <ExperienceDetails title="Source history">
                Order {d.order} · Accepted {localTime(d.at)}
              </ExperienceDetails>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
