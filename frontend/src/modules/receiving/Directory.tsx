import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z, receiptStatus, receiptRow } from '@ims/shared';
import { Card } from '../../components/Card';
import { useAuth } from '../auth/auth-context';
import { button, field, primary } from '../purchases/OrderEditor';
import { grnPath } from './access';
const meta = z.object({ before: z.string().nullable() });
const orders = z.object({
  data: z.array(
    z.object({ id: z.string(), number: z.string(), supplier: z.string(), warehouse: z.string() }),
  ),
  meta,
});
const notes = z.object({ data: z.array(receiptRow), meta });
export function Directory({
  choosing,
  select,
}: {
  choosing: boolean;
  select: (id: string) => void;
}) {
  const { user, authorizedRequest } = useAuth();
  const [pages, page] = useState<string[]>([]);
  const [status, setStatus] = useState('');
  const [q, search] = useState('');
  const before = pages.at(-1);
  const list = useQuery<z.infer<typeof orders> | z.infer<typeof notes>>({
    queryKey: ['grn', user?.id, choosing, q, status, before],
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) => {
      const suffix =
        '?' +
        new URLSearchParams({ q, ...(status ? { status } : {}), ...(before ? { before } : {}) });
      return choosing
        ? authorizedRequest(grnPath + '/orders' + suffix, orders, { signal })
        : authorizedRequest(grnPath + suffix, notes, { signal });
    },
  });
  const next = list.data?.meta.before;
  return (
    <Card title={choosing ? 'Select an approved order' : 'Delivery register'}>
      <form
        className="mb-4 flex flex-wrap items-end gap-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          page([]);
          search(String(form.get('search') ?? '').trim());
          setStatus(String(form.get('status') ?? ''));
        }}
      >
        <label className="min-w-0 flex-1 basis-52">
          {choosing ? 'Order or supplier' : 'GRN, order, supplier or delivery note'}
          <input type="search" maxLength={80} name="search" className={field} />
        </label>
        {!choosing && (
          <label>
            Status
            <select name="status" className={field}>
              <option value="">All statuses</option>
              {receiptStatus.options.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        )}
        <button type="submit" className={primary}>
          Search
        </button>
      </form>
      {list.isPending ? (
        <p role="status">Loading…</p>
      ) : list.isError ? (
        <button className={button} onClick={() => void list.refetch()}>
          List unavailable. Retry
        </button>
      ) : list.data.data.length === 0 ? (
        <p role="status">
          {choosing
            ? 'No matching approved orders at your warehouse.'
            : 'No matching goods received notes.'}
        </p>
      ) : (
        <ul className="divide-y divide-slate-200">
          {list.data.data.map((row) => (
            <li
              key={row.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
            >
              <div className="min-w-0">
                <p className="font-semibold text-navy-900">
                  {row.number} · {'supplier' in row ? row.supplier : row.supplierName}
                </p>
                {'supplier' in row ? (
                  <p>{row.warehouse}</p>
                ) : (
                  <>
                    <p>
                      {row.status} · {row.orderNumber} · {row.warehouseName}
                    </p>
                    <p>
                      {row.deliveryDate} · {row.deliveryNote}
                    </p>
                  </>
                )}
              </div>
              <button className={button} onClick={() => select(row.id)}>
                {choosing ? 'Select' : 'Open'} {row.number}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap gap-3">
        {pages.length > 0 && (
          <button className={button} onClick={() => page(pages.slice(0, -1))}>
            Previous
          </button>
        )}
        {next && (
          <button className={button} onClick={() => page([...pages, next])}>
            Next
          </button>
        )}
      </div>
    </Card>
  );
}
