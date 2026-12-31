import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { apiSuccessSchema, objectIdSchema, z } from '@ims/shared';
import { Card, PageHeader } from '../../../components/Card';
import { useAuth } from '../../auth/auth-context';
import { canAccess } from '../../auth/permissions';

import { useOrderAccess } from '../../purchases/access';
import { useReceiptAccess } from '../../receiving/access';
import { ExperienceDetails } from '../../../components/Experience';

const shortcuts = [
  [
    'inventory.balances.read',
    '/inventory/balances',
    'View stock balances',
    'Check quantities by item and location.',
  ],
  [
    'inventory.items.read',
    '/inventory/items',
    'Browse items',
    'Check SKUs, units and reorder levels.',
  ],
  [
    'inventory.locations.read',
    '/inventory/locations',
    'Find locations',
    'Look up where stock is kept.',
  ],
  [
    'suppliers.read',
    '/purchasing/suppliers',
    'Find suppliers',
    'Review contacts, terms and currencies.',
  ],
  [
    'inventory.counts.read',
    '/inventory/counts',
    'Review stock counts',
    'Follow the progress of physical counts.',
  ],
  [
    'inventory.transfers.post',
    '/inventory/transfers',
    'Transfer stock',
    'Check both warehouses before moving goods.',
  ],
  [
    'inventory.reconciliation.read',
    '/inventory/reconciliation',
    'Reconcile stock',
    'Compare quantities against movements and FIFO layers.',
  ],
  ['audit.read', '/audit', 'Review activity', 'Check sign-ins and changes.'],
] as const;

const records = apiSuccessSchema(z.array(z.object({ id: objectIdSchema })));

function SetupCheck() {
  const { authorizedRequest, user } = useAuth();
  const check = useQuery({
    queryKey: ['inventory', 'setup', user?.id],
    enabled: false,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const [items, locations] = await Promise.all(
        ['items', 'locations'].map((kind) =>
          authorizedRequest('/inventory/' + kind + '?status=active&limit=1', records, { signal }),
        ),
      );
      return { items: Boolean(items?.data.length), locations: Boolean(locations?.data.length) };
    },
  });
  return (
    <div className="mt-2">
      <button
        type="button"
        disabled={check.isFetching}
        className="font-medium text-blue-800 underline"
        onClick={() => void check.refetch()}
      >
        {check.isFetching
          ? 'Checking setup…'
          : check.data
            ? 'Check setup again'
            : 'Check stock setup'}
      </button>
      {check.isError && <p role="alert">Could not verify both lists. Try again.</p>}
      {check.isSuccess && !check.isFetching && (
        <ul
          aria-label="Stock setup results"
          role="list"
          className="mt-2 list-inside list-disc"
          aria-live="polite"
        >
          <li>
            <Link className="underline" to="/inventory/items">
              {check.data.items ? 'Active item found' : 'Review items — no active item found'}
            </Link>
          </li>
          <li>
            <Link className="underline" to="/inventory/locations">
              {check.data.locations
                ? 'Active location found'
                : 'Review locations — no active location found'}
            </Link>
          </li>
        </ul>
      )}
    </div>
  );
}

export function OverviewPage() {
  const { user } = useAuth();
  const orders = useOrderAccess();
  const receipts = useReceiptAccess();
  if (!user) return null;
  const links: (readonly [string, string, string, string])[] = shortcuts.filter(([permission]) =>
    canAccess(user, permission),
  );
  const has = (permission: string) => user.permissions.includes(permission);
  if (orders.isSuccess && orders.data.includes('read'))
    links.unshift([
      '',
      '/purchasing/orders',
      'Check purchase orders',
      'Review outstanding deliveries and approved orders.',
    ]);
  if (receipts.isSuccess && receipts.data.includes('read'))
    links.unshift([
      '',
      '/purchasing/grns',
      'Check goods received',
      'Match supplier deliveries to approved orders.',
    ]);
  if (has('purchasing.access.request') || has('purchasing.access.review'))
    links.push(
      [
        '',
        '/settings/purchasing-responsibilities',
        'Review responsibilities',
        'Check assigned duties and the approved warehouse.',
      ],
      [
        '',
        '/purchasing/access',
        'Manage purchasing access',
        'Check individual requests and approvals.',
      ],
    );
  if (has('inventory.opening.request') || has('inventory.requests.read'))
    links.push([
      '',
      '/inventory/opening-stock',
      'Check opening stock',
      'Use an independently verified opening register.',
    ]);
  if (has('inventory.adjustments.request') || has('inventory.requests.read'))
    links.push([
      '',
      '/inventory/adjustments',
      'Check adjustments',
      'Record or review a documented difference.',
    ]);
  const setup = [
    'inventory.items.create',
    'inventory.locations.create',
    'inventory.items.read',
    'inventory.locations.read',
  ].every((permission) => canAccess(user, permission));
  return (
    <>
      <PageHeader title="Overview" description="Choose a task to get started." />
      {setup && (
        <div className="mb-5 rounded-xl border border-blue-100 bg-blue-50 p-5 text-sm leading-6 text-navy-900">
          <h2 className="mb-1 font-semibold">Setting up your stock?</h2>
          <p>
            Check your locations and item units first. Review existing balances before recording
            opening stock to avoid counting the same goods twice.
          </p>
          <SetupCheck />
        </div>
      )}
      {(orders.isError || receipts.isError) && (
        <p role="alert" className="mb-3">
          Purchasing access could not be verified. Check your assignment before continuing.
        </p>
      )}
      {(orders.isFetching || receipts.isFetching) && (
        <p role="status">Checking purchasing access…</p>
      )}
      {(orders.data?.includes('read') || receipts.data?.includes('read')) && (
        <ExperienceDetails title="Delivery checks">
          <p className="mb-4 text-sm">
            Match the warehouse, order, delivery reference and units. A draft does not add stock.
            Only posted receipts change balances.
          </p>
        </ExperienceDetails>
      )}
      {links.length ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {links.map(([, path, title, description]) => (
            <Link
              key={path}
              to={path}
              className="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200 transition hover:ring-blue-400 focus-visible:outline-2 focus-visible:outline-blue-600"
            >
              <h2 className="flex items-center justify-between gap-2 font-semibold text-blue-800">
                {title}
                <span aria-hidden="true">→</span>
              </h2>
              <p className="mt-2 text-sm text-slate-600">{description}</p>
            </Link>
          ))}
        </div>
      ) : (
        <Card title="Your workspace">
          Use the menu for your available tasks. If you need more access, contact your
          administrator.
        </Card>
      )}
    </>
  );
}
