import { createCategorySchema, updateCategorySchema, type CategoryRecord } from '@ims/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Card, PageHeader } from '../../../components/Card';
import { CatalogEmpty, CatalogSearch } from '../../../components/CatalogControls';
import { StatusBadge } from '../../../components/StatusBadge';
import { useAuth } from '../../auth/auth-context';
import { canAccess } from '../../auth/permissions';
import { listCategories, saveCategory } from '../api/master-data';

const primary =
  'rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50';
const secondary =
  'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 disabled:opacity-50';
const field = 'mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2';
type Editor = 'new' | CategoryRecord;
export function CategoriesPage() {
  const { user, authorizedRequest } = useAuth();
  const create = user && canAccess(user, 'inventory.categories.create');
  const update = user && canAccess(user, 'inventory.categories.update');
  const cache = useQueryClient();
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [pages, setPages] = useState<string[]>([]);
  const [editing, setEditing] = useState<Editor | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [active, setActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [message, setMessage] = useState('');
  const nameField = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const before = pages.at(-1);
  const query = useQuery({
    queryKey: ['inventory', 'categories', search, status, before],
    queryFn: ({ signal }) => listCategories(authorizedRequest, search, status, before, signal),
    retry: false,
  });
  const rows = query.data ?? [];
  useEffect(() => {
    if (editing) nameField.current?.focus();
  }, [editing]);
  function open(target: Editor, button: HTMLButtonElement) {
    opener.current = button;
    setName(target === 'new' ? '' : target.name);
    setDescription(target === 'new' ? '' : target.description);
    setActive(target === 'new' || target.isActive);
    setInvalid(false);
    setError('');
    setMessage('');
    setEditing(target);
  }
  function close() {
    setEditing(null);
    opener.current?.focus();
  }
  function clear() {
    setInput('');
    setSearch('');
    setStatus('all');
    setPages([]);
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!editing || busy) return;
    const parsed = createCategorySchema.safeParse({ name, description });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the category details.');
      setInvalid(true);
      nameField.current?.focus();
      return;
    }
    setError('');
    setInvalid(false);
    setBusy(true);
    try {
      const saved = await saveCategory(
        authorizedRequest,
        editing === 'new'
          ? { input: parsed.data }
          : {
              id: editing.id,
              input: updateCategorySchema.parse({
                ...parsed.data,
                version: editing.version,
                isActive: active,
              }),
            },
      );
      await Promise.all(
        ['categories', 'items'].map((key) =>
          cache.invalidateQueries({ queryKey: ['inventory', key] }),
        ),
      );
      if (editing === 'new') clear();
      setMessage(
        editing === 'new'
          ? 'Category created.'
          : editing.isActive === saved.isActive
            ? 'Category saved.'
            : saved.isActive
              ? 'Category activated.'
              : 'Category deactivated. Existing item links are preserved.',
      );
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save this category.');
      await query.refetch();
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader
          title="Categories"
          description="Group similar items so they are easier to find."
        />
        {create && (
          <button
            aria-disabled={Boolean(editing)}
            className={primary + ' mb-4 aria-disabled:opacity-50'}
            onClick={(e) => {
              if (!editing) open('new', e.currentTarget);
            }}
          >
            Create category
          </button>
        )}
      </div>
      {message && (
        <p role="status" className="mb-4 rounded-lg bg-green-50 p-3 text-sm text-green-800">
          {message}
        </p>
      )}
      {editing && (
        <div className="mb-5">
          <Card title={editing === 'new' ? 'Create category' : 'Edit category'}>
            <form
              noValidate
              onSubmit={(e) => void save(e)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !busy) close();
              }}
              className="grid max-w-2xl gap-4 text-sm font-medium text-slate-700"
            >
              <label>
                Category name
                <input
                  ref={nameField}
                  className={field}
                  required
                  maxLength={100}
                  value={name}
                  aria-invalid={invalid}
                  aria-describedby={invalid ? 'category-error' : undefined}
                  onChange={(e) => {
                    setName(e.target.value);
                    setInvalid(false);
                  }}
                />
              </label>
              <label>
                Description (optional)
                <textarea
                  rows={2}
                  className={field}
                  maxLength={500}
                  placeholder="Which items belong in this group?"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>
              {editing !== 'new' && (
                <div>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={active}
                      onChange={(e) => setActive(e.target.checked)}
                      aria-describedby="category-status"
                    />
                    Active
                  </label>
                  <p className="mt-1 font-normal text-slate-600" id="category-status">
                    Inactive categories keep existing items and cannot be assigned to new ones.
                  </p>
                </div>
              )}
              {error && (
                <p id="category-error" role="alert" className="text-red-700">
                  {error}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button disabled={busy} className={primary}>
                  {busy
                    ? 'Saving…'
                    : editing !== 'new' && editing.isActive !== active
                      ? active
                        ? 'Activate category'
                        : 'Deactivate category'
                      : 'Save category'}
                </button>
                <button disabled={busy} type="button" className={secondary} onClick={close}>
                  Cancel
                </button>
              </div>
            </form>
          </Card>
        </div>
      )}
      <Card>
        <form
          className="mb-4 flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setSearch(input.trim());
            setPages([]);
          }}
        >
          <CatalogSearch
            label="categories"
            hint="Category name"
            value={input}
            onChange={(s) => setInput(s.slice(0, 100))}
          />
          <label className="text-sm font-medium text-slate-700">
            Status
            <select
              className={field}
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPages([]);
              }}
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </label>
          <button className={secondary}>Search</button>
        </form>
        {query.isPending ? (
          <p role="status" className="py-8 text-center text-sm">
            Loading categories…
          </p>
        ) : query.isError ? (
          <p role="alert" className="py-8 text-center text-sm text-red-700">
            Could not load categories.{' '}
            <button className="underline" onClick={() => void query.refetch()}>
              Retry
            </button>
          </p>
        ) : !rows.length ? (
          <CatalogEmpty
            label="categories"
            canCreate={Boolean(create)}
            filtered={Boolean(search || status !== 'all' || before)}
            clear={clear}
          />
        ) : (
          <ul className="divide-y divide-slate-100 border-t border-slate-200">
            {rows.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 py-4">
                <div className="w-full min-w-0 break-words sm:flex-1">
                  <h3 className="font-semibold text-slate-900">{c.name}</h3>
                  {c.description && (
                    <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">
                      {c.description}
                    </p>
                  )}
                </div>
                <StatusBadge tone={c.isActive ? 'success' : 'neutral'}>
                  {c.isActive ? 'Active' : 'Inactive'}
                </StatusBadge>
                {update && (
                  <button
                    aria-label={'Edit ' + c.name}
                    aria-disabled={Boolean(editing)}
                    onClick={(e) => {
                      if (!editing) open(c, e.currentTarget);
                    }}
                    className="rounded px-3 py-2 text-sm font-medium text-blue-700 hover:underline aria-disabled:opacity-50"
                  >
                    Edit
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4 text-sm">
          <span>Page {pages.length + 1}</span>
          <div className="flex gap-2">
            <button
              className={secondary}
              disabled={!before || query.isFetching}
              onClick={() => setPages(pages.slice(0, -1))}
            >
              Previous
            </button>
            <button
              className={secondary}
              disabled={rows.length < 20 || query.isFetching}
              onClick={() => setPages([...pages, rows.at(-1)!.id])}
            >
              Next
            </button>
          </div>
        </div>
      </Card>
    </>
  );
}
