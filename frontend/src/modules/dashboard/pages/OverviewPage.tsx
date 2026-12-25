import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { apiSuccessSchema, objectIdSchema, z } from '@ims/shared';
import { Card, PageHeader } from '../../../components/Card';
import { useAuth } from '../../auth/auth-context';
import { canAccess } from '../../auth/permissions';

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
  if (!user) return null;
  const links = shortcuts.filter(([permission]) => canAccess(user, permission));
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
