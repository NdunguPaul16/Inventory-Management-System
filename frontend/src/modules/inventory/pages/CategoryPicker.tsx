import type { CategorySummary } from '@ims/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useAuth } from '../../auth/auth-context';
import { listCategories } from '../api/master-data';

type Selection = CategorySummary | null | undefined;
export function CategoryPicker({
  filter = false,
  value,
  onChange,
}: {
  filter?: boolean;
  value: Selection;
  onChange: (next: Selection) => void;
}) {
  const { authorizedRequest } = useAuth();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [q, setQ] = useState('');
  const [pages, setPages] = useState<string[]>([]);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const id = useId();
  const status = filter ? 'all' : 'active';
  const before = pages.at(-1);
  const results = useQuery({
    queryKey: ['inventory', 'categories', q, status, before],
    queryFn: ({ signal }) => listCategories(authorizedRequest, q, status, before, signal),
    enabled: open,
    retry: false,
  });
  useEffect(() => {
    if (open) search.current?.focus();
  }, [open]);
  useEffect(() => {
    const timeout = setTimeout(() => {
      setQ(input.trim());
      setPages([]);
    }, 250);
    return () => clearTimeout(timeout);
  }, [input]);
  function close() {
    setOpen(false);
    setInput('');
    setQ('');
    setPages([]);
    trigger.current?.focus();
  }
  function choose(next: Selection) {
    onChange(next);
    close();
  }
  const choice = value
    ? value.name + (value.isActive ? '' : ' (inactive)')
    : filter && value === undefined
      ? 'All categories'
      : 'Uncategorized';
  const option =
    'block w-full text-left rounded-md px-3 py-2 hover:bg-blue-50 focus-visible:ring-2 break-words';
  return (
    <div
      className="min-w-0 w-full text-sm text-slate-700 sm:max-w-xs"
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      }}
    >
      <span id={id} className="font-medium">
        {filter ? 'Filter by category' : 'Category (optional)'}
      </span>
      <button
        type="button"
        ref={trigger}
        aria-expanded={open}
        aria-labelledby={id + ' ' + id + '-choice'}
        onClick={() => (open ? close() : setOpen(true))}
        className="mt-1 flex w-full items-center justify-between gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-left"
      >
        <span id={id + '-choice'} className="min-w-0 break-words">
          {choice}
        </span>
        <span aria-hidden="true">▾</span>
      </button>
      {!filter && value && !value.isActive && (
        <p className="mt-1 text-amber-800">Keep this existing link or choose an active category.</p>
      )}
      {open && (
        <div className="mt-1 rounded-lg border border-slate-200 bg-white p-2 shadow-sm">
          <input
            ref={search}
            type="search"
            maxLength={100}
            aria-label={filter ? 'Search category filters' : 'Find a category'}
            placeholder="Type a category name"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault();
            }}
            className="w-full rounded-md border border-slate-300 px-3 py-2"
          />
          {filter && (
            <button type="button" className={option} onClick={() => choose(undefined)}>
              All categories
            </button>
          )}
          <button type="button" className={option} onClick={() => choose(null)}>
            Uncategorized
          </button>
          {input.trim() !== q || results.isPending ? (
            <p role="status">Searching…</p>
          ) : results.isError ? (
            <p role="alert">
              Categories unavailable.{' '}
              <button type="button" className="underline" onClick={() => void results.refetch()}>
                Retry
              </button>
            </p>
          ) : (
            <>
              {results.data.length === 0 && (
                <p role="status" className="p-2">
                  No matching categories.
                </p>
              )}
              <div className="max-h-56 overflow-y-auto border-t border-slate-200">
                {results.data.map((c) => (
                  <button key={c.id} type="button" className={option} onClick={() => choose(c)}>
                    {c.name}
                    {!c.isActive && ' (inactive)'}
                  </button>
                ))}
              </div>
              <div className="flex justify-between text-blue-700">
                {before && (
                  <button
                    type="button"
                    className="p-2"
                    onClick={() => setPages(pages.slice(0, -1))}
                  >
                    Previous categories
                  </button>
                )}
                {results.data.length === 20 && (
                  <button
                    type="button"
                    className="p-2"
                    onClick={() => setPages([...pages, results.data.at(-1)!.id])}
                  >
                    More categories
                  </button>
                )}
              </div>
            </>
          )}
          <button type="button" className="px-3 py-2 font-medium text-blue-700" onClick={close}>
            Close without changing
          </button>
        </div>
      )}
    </div>
  );
}
