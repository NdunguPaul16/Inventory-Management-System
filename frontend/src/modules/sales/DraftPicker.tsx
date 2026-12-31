import { useState, type FormEvent, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../auth/auth-context';
import { field, secondary, problem } from './display';

export type Choices<T> = { rows: T[]; next: string | null };

// A native search form and real buttons support keyboard and touch equally.
// Separate from the draft form so Enter cannot accidentally save a draft.
export function DraftPicker<T extends { id: string }>({
  label,
  placeholder,
  fetchPage,
  describe,
  choose,
  cancel,
}: {
  label: string;
  placeholder: string;
  fetchPage: (q: string, cursor: string | undefined, signal: AbortSignal) => Promise<Choices<T>>;
  describe: (item: T) => ReactNode;
  choose: (item: T) => void;
  cancel: () => void;
}) {
  const { user } = useAuth();
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [pages, setPages] = useState<string[]>([]);
  const cursor = pages.at(-1);
  const result = useQuery({
    queryKey: ['draftPicker', user?.id, label, q, cursor],
    queryFn: ({ signal }) => fetchPage(q, cursor, signal),
    retry: false,
    gcTime: 0,
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    setQ(search.trim());
    setPages([]);
  }
  const next = result.data?.next;
  return (
    <section
      aria-label={'Choose ' + label}
      className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-3"
    >
      <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
        <label className="min-w-0 flex-1 basis-48 text-sm font-medium">
          Search {label}
          <input
            className={field}
            type="search"
            autoFocus
            maxLength={100}
            placeholder={placeholder}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <button className={secondary}>Find</button>
        <button type="button" className={secondary} onClick={cancel}>
          Cancel search
        </button>
      </form>
      {result.isPending ? (
        <p role="status">Finding matches…</p>
      ) : result.isError ? (
        <div role="alert">
          {problem(result.error)}{' '}
          <button className={secondary} onClick={() => void result.refetch()}>
            Retry
          </button>
        </div>
      ) : result.data.rows.length === 0 ? (
        <p role="status">No matches found. Try another search.</p>
      ) : (
        <ul className="divide-y divide-slate-200 rounded-lg bg-white">
          {result.data.rows.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className="min-h-11 w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-blue-100 focus-visible:outline-blue-600 [overflow-wrap:anywhere]"
                onClick={() => choose(item)}
              >
                {describe(item)}
              </button>
            </li>
          ))}
        </ul>
      )}
      {(pages.length > 0 || next) && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            className={secondary}
            disabled={!pages.length}
            onClick={() => setPages(pages.slice(0, -1))}
          >
            Previous matches
          </button>
          <button
            className={secondary}
            disabled={!next}
            onClick={() => next && setPages([...pages, next])}
          >
            More matches
          </button>
        </div>
      )}
    </section>
  );
}
