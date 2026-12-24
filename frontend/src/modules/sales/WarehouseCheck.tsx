import { RequestReview } from './CommercialReview';
import { commercialRights } from '@ims/shared';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { salesWarehouseResult, salesAvailabilityResult, type SaleSnapshot } from '@ims/shared';
import { useAuth } from '../auth/auth-context';
import { field, secondary, problem } from './display';

export function WarehouseCheck({ draft }: { draft: SaleSnapshot }) {
  const { user, authorizedRequest } = useAuth();
  const [selected, select] = useState('');
  const path = '/sales/drafts/' + draft.id;
  const warehouses = useQuery({
    queryKey: ['sales-warehouses', user?.id, draft.id, draft.version],
    queryFn: ({ signal }) =>
      authorizedRequest(path + '/warehouses', salesWarehouseResult, { signal }),
    gcTime: 0,
    retry: false,
  });
  if (warehouses.isError)
    return (
      <p role="alert">
        Warehouse selection unavailable. {problem(warehouses.error)}{' '}
        <button className={secondary} onClick={() => void warehouses.refetch()}>
          Retry warehouses
        </button>
      </p>
    );
  if (warehouses.isPending || warehouses.isFetching)
    return <p role="status">Checking assigned warehouses…</p>;
  const sites = warehouses.data.data;
  const id =
    sites.length === 1 ? sites[0]!.id : (sites.find((site) => site.id === selected)?.id ?? '');
  return (
    <section
      aria-label="Fulfillment"
      className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
    >
      {sites.length === 0 ? (
        <p role="status">No active fulfillment warehouse assigned. Ask your administrator.</p>
      ) : (
        <>
          <label className="block text-sm font-semibold">
            Fulfillment warehouse
            <select className={field} value={id} onChange={(event) => select(event.target.value)}>
              {sites.length > 1 && <option value="">Choose a warehouse</option>}
              {sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.code} · {site.name}
                </option>
              ))}
            </select>
          </label>
          {id && <Availability key={id} warehouseId={id} draft={draft} />}
          {id &&
            user?.permissions.includes(commercialRights.request) &&
            user.permissions.includes('sales.pricing.resolve') && (
              <RequestReview key={'review' + id} draft={draft} warehouseId={id} />
            )}
        </>
      )}
    </section>
  );
}

function Availability({ warehouseId, draft }: { warehouseId: string; draft: SaleSnapshot }) {
  const { authorizedRequest, user } = useAuth();
  const check = useQuery({
    queryKey: ['sales-availability', user?.id, draft.id, draft.version, warehouseId],
    enabled: false,
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) =>
      authorizedRequest('/sales/drafts/' + draft.id + '/availability', salesAvailabilityResult, {
        signal,
        method: 'POST',
        body: { warehouseId, version: draft.version },
      }),
  });
  return (
    <div className="space-y-2 text-sm">
      <button
        className={secondary}
        disabled={check.isFetching}
        onClick={() => void check.refetch()}
      >
        {check.isFetching ? 'Checking stock…' : 'Check available stock'}
      </button>
      <p>Stock can change. This check reserves nothing.</p>
      {check.isError ? (
        <p role="alert">{problem(check.error)}</p>
      ) : (
        !check.isFetching &&
        check.data && (
          <ul role="status" className="space-y-1">
            {check.data.data.rows.map((r) => (
              <li className="break-words" key={r.itemId}>
                <strong>{r.sku}</strong> · Need {r.required} {r.baseUnit} · Available {r.available}{' '}
                {r.baseUnit} · {r.enough ? 'Enough on hand' : 'Short of stock'}
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}
