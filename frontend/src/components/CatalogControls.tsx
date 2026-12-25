export function CatalogSearch({
  label,
  value,
  onChange,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint: string;
}) {
  return (
    <label className="min-w-0 w-full flex-auto text-sm font-medium text-slate-700 sm:w-auto sm:flex-1">
      Search {label}
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={hint}
        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-blue-600 focus:ring-2 focus:ring-blue-200"
      />
    </label>
  );
}

export function CatalogEmpty({
  label,
  filtered,
  canCreate,
  clear,
}: {
  label: 'items' | 'locations' | 'suppliers' | 'categories' | 'customers';
  filtered: boolean;
  canCreate: boolean;
  clear: () => void;
}) {
  return (
    <div role="status" className="space-y-2 py-8 text-center text-sm text-slate-600">
      <p className="font-medium text-slate-900">No {label} found.</p>
      {filtered ? (
        <button type="button" onClick={clear} className="rounded px-2 py-1 text-blue-700 underline">
          Clear filters and show all
        </button>
      ) : (
        <p>
          {canCreate
            ? {
                categories:
                  'Use Create category to group similar products. Existing items can stay uncategorized.',
                items: 'Use Create item above to add a SKU, a name and a base unit.',
                locations: 'Use Create location above to add a place where stock is kept.',
                customers: 'Use Create customer to start a customer profile.',
                suppliers: 'Use Create supplier above to record a supplier and its currencies.',
              }[label]
            : 'Ask an administrator to add a record if you expected to see one here.'}
        </p>
      )}
    </div>
  );
}
