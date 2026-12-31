import { Suspense, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { Icon } from '../components/Icon';
import { ExperienceSelector } from '../components/Experience';
import { StatusBadge } from '../components/StatusBadge';
import { useHealth } from '../modules/dashboard/hooks/useHealth';
import { useAuth } from '../modules/auth/auth-context';
import { ProfileMenu } from '../modules/auth/components/ProfileMenu';
import { visibleNavigation } from '../modules/auth/permissions';
import { useOrderAccess } from '../modules/purchases/access';
import { useReceiptAccess } from '../modules/receiving/access';
import { AVAILABLE_SECTIONS, SYSTEM_STATUS_PATH, type NavSection } from './navigation';

function navLinkClass({ isActive }: { isActive: boolean }) {
  return `block rounded-md px-3 py-1.5 text-sm transition-colors ${
    isActive
      ? 'bg-navy-700 font-medium text-white'
      : 'text-navy-200 hover:bg-navy-800 hover:text-white'
  }`;
}

function Sidebar({ onNavigate, sections }: { onNavigate: () => void; sections: NavSection[] }) {
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  return (
    <nav aria-label="Main" className="flex h-full flex-col">
      <div className="flex h-16 shrink-0 items-center gap-2.5 border-b border-navy-800 px-5">
        <span className="grid size-8 place-items-center rounded-lg bg-blue-600 text-sm font-bold text-white">
          IM
        </span>
        <span className="text-sm font-semibold leading-tight text-white">Inventory inc</span>
        <button
          type="button"
          onClick={onNavigate}
          className="ml-auto rounded p-2 text-white lg:hidden"
          aria-label="Dismiss navigation"
        >
          <Icon name="close" />
        </button>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {sections.map((section) => (
          <div key={section.id}>
            <h2 className="mb-1 flex items-center gap-2 px-3 text-xs font-semibold uppercase tracking-wider text-navy-300">
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded py-2 text-left uppercase hover:text-white focus-visible:outline-2"
                aria-expanded={!closed[section.id]}
                aria-controls={'nav-' + section.id}
                onClick={() =>
                  setClosed((current) => ({ ...current, [section.id]: !current[section.id] }))
                }
              >
                <Icon name={section.icon} className="size-4" />
                {section.label}
                <span className="ml-auto" aria-hidden="true">
                  {closed[section.id] ? '+' : '-'}
                </span>
              </button>
            </h2>
            <ul id={'nav-' + section.id} hidden={closed[section.id]} className="space-y-0.5">
              {section.items.map((item) => (
                <li key={item.path}>
                  <NavLink to={item.path} end className={navLinkClass} onClick={onNavigate}>
                    {item.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="border-t border-navy-800 px-3 py-3">
        <NavLink to={SYSTEM_STATUS_PATH} className={navLinkClass} onClick={onNavigate}>
          <span className="flex items-center gap-2">
            <Icon name="status" className="size-4" />
            System status
          </span>
        </NavLink>
      </div>
    </nav>
  );
}

function ApiStatusPill({ health }: { health: ReturnType<typeof useHealth> }) {
  const { data, error, isPending } = health;
  let badge;
  if (isPending) badge = <StatusBadge tone="neutral">Checking</StatusBadge>;
  else if (error) badge = <StatusBadge tone="danger">API offline</StatusBadge>;
  else if (data?.status === 'ok') badge = <StatusBadge tone="success">Online</StatusBadge>;
  else badge = <StatusBadge tone="warning">Degraded</StatusBadge>;
  return (
    <Link to={SYSTEM_STATUS_PATH} aria-label="System status" className="rounded-full">
      {badge}
    </Link>
  );
}

/** Navy sidebar, top bar and white content area (spec §15). Sidebar becomes a drawer below `lg`. */
export function AppLayout() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLElement>(null);
  const location = useLocation();
  const { user } = useAuth();
  const health = useHealth();
  const access = useOrderAccess();
  const receipts = useReceiptAccess();
  const sections = user
    ? visibleNavigation(AVAILABLE_SECTIONS, user)
        .map((section) => ({
          ...section,
          items: section.items.filter(
            (item) =>
              (!['/finance/receipts', '/finance/shifts'].includes(item.path) ||
                health.data?.app.environment === 'test') &&
              (item.path !== '/reports/trading' ||
                (health.data?.app.environment === 'test' &&
                  ((user.permissions.includes('reports.read') &&
                    user.permissions.includes('inventory.items.read') &&
                    (user.permissions.includes('inventory.balances.read') ||
                      user.permissions.includes('inventory.movements.read'))) ||
                    (access.isSuccess && access.data.includes('read')) ||
                    (receipts.isSuccess && receipts.data.includes('read'))))) &&
              (item.path !== '/purchasing/orders' ||
                (access.isSuccess && access.data.includes('read'))) &&
              (item.path !== '/purchasing/grns' ||
                (receipts.isSuccess && receipts.data.includes('read'))),
          ),
        }))
        .filter((section) => section.items.length)
    : [];
  const title =
    sections.flatMap((section) => section.items).find((item) => item.path === location.pathname)
      ?.label ?? (location.pathname === SYSTEM_STATUS_PATH ? 'System status' : 'Inventory inc');

  useEffect(() => {
    if (!open) return;
    const menuButton = trigger.current;
    drawer.current?.querySelector('button')?.focus();
    const desktop = window.matchMedia?.('(min-width: 64rem)');
    const resized = () => {
      if (desktop?.matches) setOpen(false);
    };
    desktop?.addEventListener('change', resized);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      desktop?.removeEventListener('change', resized);
      menuButton?.focus();
    };
  }, [open]);

  return (
    <div className="min-h-dvh">
      {/* Mobile / tablet drawer */}
      {open && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/50 lg:hidden"
          aria-hidden="true"
          onClick={() => setOpen(false)}
        />
      )}
      <aside
        ref={drawer}
        id="sidebar"
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-navy-900 transition-transform lg:translate-x-0 ${
          open ? 'translate-x-0' : 'invisible -translate-x-full lg:visible'
        }`}
      >
        <Sidebar onNavigate={() => setOpen(false)} sections={sections} />
      </aside>

      <div className="lg:pl-64" inert={open}>
        <header className="sticky top-0 z-20 flex min-h-16 flex-wrap items-center gap-x-3 border-b border-slate-200 bg-white px-4 sm:px-6">
          <button
            ref={trigger}
            type="button"
            className="-ml-1 rounded-md p-2 text-slate-700 hover:bg-slate-100 lg:hidden"
            aria-label={open ? 'Close menu' : 'Open menu'}
            aria-controls="sidebar"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <Icon name={open ? 'close' : 'menu'} />
          </button>
          <p className="min-w-0 flex-1 truncate text-sm text-slate-500" title={title}>
            {title}
          </p>
          <div className="ml-auto flex min-h-16 items-center gap-3">
            <ApiStatusPill health={health} />
            <ProfileMenu />
          </div>
          <ExperienceSelector />
        </header>

        <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
          <Suspense fallback={<p role="status">Loading page...</p>}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  );
}
