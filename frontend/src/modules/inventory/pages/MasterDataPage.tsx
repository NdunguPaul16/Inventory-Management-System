import { FormulaHelp } from './FormulaHelp';
import { CategoryPicker } from './CategoryPicker';
import { UnitReview } from './UnitReview';
import { ConversionPreview, UnitField } from './UnitFields';
import { PurchaseFields } from './PurchaseFields';
import type { CategorySummary } from '@ims/shared';
import { CatalogEmpty, CatalogSearch } from '../../../components/CatalogControls';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import {
  itemUnitsSchema,
  purchasePreferenceChanged,
  purchasePreferenceIssue,
  z,
  createItemSchema,
  createLocationSchema,
  ITEM_TYPES,
  LOCATION_TYPES,
  updateItemSchema,
  updateLocationSchema,
} from '@ims/shared';
import { Card, PageHeader } from '../../../components/Card';
import { StatusBadge } from '../../../components/StatusBadge';
import { useAuth } from '../../auth/auth-context';
import { canAccess } from '../../auth/permissions';
import {
  createItem,
  createLocation,
  listItems,
  listLocations,
  updateItem,
  updateLocation,
  type ItemRecord,
  type LocationRecord,
} from '../api/master-data';

const PAGE_SIZE = 20;
function typeLabel(code: string) {
  return code.charAt(0) + code.slice(1).toLowerCase().replaceAll('_', ' ');
}
type Kind = 'items' | 'locations';
type Record = ItemRecord | LocationRecord;
type Draft = {
  code: string;
  name: string;
  type: string;
  baseUnit: string;
  preferredPurchaseUnit: string | null;
  allowFractionalPacks: boolean;
  description: string;
  unitConversions: { unit: string; baseQuantity: string }[];
  reorderLevel: string;
  reorderQty: string;
  leadTimeDays: string;
  trackSerial: boolean;
  trackBatch: boolean;
  isActive: boolean;
};

function blankDraft(kind: Kind): Draft {
  return {
    code: '',
    name: '',
    type: kind === 'items' ? ITEM_TYPES[0] : LOCATION_TYPES[0],
    baseUnit: 'PCS',
    preferredPurchaseUnit: null,
    allowFractionalPacks: false,
    description: '',
    unitConversions: [],
    reorderLevel: '',
    reorderQty: '',
    leadTimeDays: '',
    trackSerial: false,
    trackBatch: false,
    isActive: true,
  };
}

function recordDraft(record: Record): Draft {
  return {
    code: 'sku' in record ? record.sku : record.code,
    name: record.name,
    type: record.type,
    baseUnit: 'baseUnit' in record ? record.baseUnit : 'PCS',
    preferredPurchaseUnit: 'sku' in record ? record.preferredPurchaseUnit : null,
    allowFractionalPacks: 'sku' in record && record.allowFractionalPacks,
    description: 'sku' in record ? record.description : '',
    unitConversions: 'sku' in record ? record.unitConversions : [],
    reorderLevel: 'sku' in record ? (record.reorderLevel ?? '') : '',
    reorderQty: 'sku' in record ? (record.reorderQty ?? '') : '',
    leadTimeDays: 'sku' in record ? String(record.leadTimeDays ?? '') : '',
    trackSerial: 'trackSerial' in record ? record.trackSerial : false,
    trackBatch: 'trackBatch' in record ? record.trackBatch : false,
    isActive: record.isActive,
  };
}

export function MasterDataPage({ kind }: { kind: Kind }) {
  const { user, authorizedRequest } = useAuth();
  const queryClient = useQueryClient();
  const label = kind === 'items' ? 'Items' : 'Locations';
  const canCreate = Boolean(user && canAccess(user, `inventory.${kind}.create`));
  const canUpdate = Boolean(user && canAccess(user, `inventory.${kind}.update`));
  const [searchInput, setSearchInput] = useState('');
  const [showUnits, setShowUnits] = useState(false);
  const canReview = kind === 'items' && user && canAccess(user, 'inventory.items.read');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const canCategorize = Boolean(
    kind === 'items' && user && canAccess(user, 'inventory.categories.read'),
  );
  const [categoryFilter, setCategoryFilter] = useState<CategorySummary | null>();
  const [selected, setSelected] = useState<CategorySummary | null>(null);
  const filterId = canCategorize
    ? categoryFilter === null
      ? 'uncategorized'
      : categoryFilter?.id
    : undefined;
  const [itemType, setItemType] = useState('');
  const [cursors, setCursors] = useState<string[]>([]);
  const before = cursors.at(-1);
  const queryKey = [
    'inventory',
    kind,
    search,
    status,
    before,
    itemType,
    canCategorize,
    filterId,
  ] as const;
  const recordsQuery = useQuery({
    queryKey,
    queryFn: async ({ signal }): Promise<Record[]> =>
      kind === 'items'
        ? await listItems(authorizedRequest, search, status, before, signal, itemType, filterId)
        : await listLocations(authorizedRequest, search, status, before, signal),
    retry: false,
  });
  const [editing, setEditing] = useState<Record | 'new' | null>(null);
  const [draft, setDraft] = useState<Draft>(() => blankDraft(kind));
  const [confirmedPack, setConfirmedPack] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const records = recordsQuery.data ?? [];
  const original = editing && editing !== 'new' && 'sku' in editing ? editing : null;
  const sameBase = draft.baseUnit === original?.baseUnit;
  const sameConversions =
    original !== null &&
    JSON.stringify(draft.unitConversions) === JSON.stringify(original.unitConversions);
  const units = itemUnitsSchema.safeParse(draft);
  const unitIssues = units.error?.issues ?? [];
  const baseProblem = unitIssues.find((issue) => issue.path[0] === 'baseUnit');
  const baseError = baseProblem
    ? 'Use a code such as PCS or KG. Start with a letter and leave out quantities and spaces.'
    : '';
  const legacyUnits = sameBase && sameConversions && !units.success;
  const packKey = JSON.stringify([draft.baseUnit, draft.unitConversions, draft.trackSerial]);
  const changedPack = Boolean(
    original &&
    draft.preferredPurchaseUnit &&
    original.preferredPurchaseUnit === draft.preferredPurchaseUnit &&
    purchasePreferenceChanged(original, draft, draft.preferredPurchaseUnit),
  );
  const needsConfirmation = changedPack && confirmedPack !== packKey;
  const preferenceEdited =
    draft.preferredPurchaseUnit !== (original?.preferredPurchaseUnit ?? null);
  const splitEdited = draft.allowFractionalPacks !== (original?.allowFractionalPacks ?? false);
  const editUnits = !sameBase || !sameConversions || original?.trackSerial !== draft.trackSerial;
  function rowError(index: number, field: 'unit' | 'baseQuantity') {
    const issue = unitIssues.find(
      (issue) =>
        issue.path[0] === 'unitConversions' && issue.path[1] === index && issue.path[2] === field,
    );
    if (!issue) return '';
    if (field === 'baseQuantity') return 'Enter a positive base quantity such as 10 or 0.5.';
    return issue.code === 'custom'
      ? issue.message
      : 'Enter a code such as BUNDLE without a quantity or spaces. Start with a letter.';
  }

  function openForm(record: Record | 'new') {
    setConfirmedPack(null);
    setShowUnits(false);
    setSelected(
      record !== 'new' && 'sku' in record
        ? (record.category ??
            (record.categoryId
              ? { id: record.categoryId, name: 'Unavailable category', isActive: false }
              : null))
        : null,
    );
    setEditing(record);
    setDraft(record === 'new' ? blankDraft(kind) : recordDraft(record));
    setFormError(null);
    setSuccess(null);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || busy || (editing === 'new' ? !canCreate : !canUpdate)) return;
    setFormError(null);
    setBusy(true);
    try {
      if (kind === 'items') {
        if (!units.success && !legacyUnits) {
          setFormError('Check the highlighted unit fields before saving.');
          return;
        }
        if (editUnits || preferenceEdited || splitEdited) {
          const issue = purchasePreferenceIssue(
            { ...draft, isActive: true },
            draft.preferredPurchaseUnit,
          );
          if (issue || needsConfirmation) {
            setFormError(issue ?? 'Select the preferred pack again to confirm its new size.');
            return;
          }
        }
        const value = {
          ...(original && { version: original.version }),
          ...((preferenceEdited || (changedPack && confirmedPack === packKey)) && {
            preferredPurchaseUnit: draft.preferredPurchaseUnit,
          }),
          ...(splitEdited && { allowFractionalPacks: draft.allowFractionalPacks }),
          sku: draft.code,
          ...(canCategorize && (selected?.id ?? null) !== (original?.categoryId ?? null)
            ? { categoryId: selected?.id ?? null }
            : {}),
          name: draft.name,
          type: draft.type,
          ...(!sameBase && { baseUnit: draft.baseUnit }),
          description: draft.description,
          ...(!sameConversions && { unitConversions: draft.unitConversions }),
          reorderLevel: draft.reorderLevel.trim() || (editing === 'new' ? undefined : null),
          reorderQty: draft.reorderQty.trim() || (editing === 'new' ? undefined : null),
          leadTimeDays: draft.leadTimeDays.trim()
            ? Number(draft.leadTimeDays)
            : editing === 'new'
              ? undefined
              : null,
          trackSerial: draft.trackSerial,
          trackBatch: draft.trackBatch,
        };
        if (editing === 'new') {
          const parsed = createItemSchema.parse(value);
          await createItem(authorizedRequest, parsed);
        } else {
          const parsed = updateItemSchema.parse({ ...value, isActive: draft.isActive });
          await updateItem(authorizedRequest, editing.id, parsed);
        }
      } else {
        const value = { code: draft.code, name: draft.name, type: draft.type };
        if (editing === 'new') {
          const parsed = createLocationSchema.parse(value);
          await createLocation(authorizedRequest, parsed);
        } else {
          const parsed = updateLocationSchema.parse({ ...value, isActive: draft.isActive });
          await updateLocation(authorizedRequest, editing.id, parsed);
        }
      }
      await queryClient.invalidateQueries({ queryKey: ['inventory', kind] });
      setCursors([]);
      setEditing(null);
      setSuccess(`${kind === 'items' ? 'Item' : 'Location'} saved.`);
    } catch (error) {
      if (error instanceof z.ZodError) {
        const issue = error.issues[0];
        const hints: { [field: string]: string } = {
          sku: 'Enter a SKU.',
          code: 'Enter a location code.',
          name: 'Enter a name of at least two characters.',
          reorderQty: 'Reorder quantity must be greater than zero.',
          reorderLevel: 'Reorder level must be zero or higher.',
          leadTimeDays: 'Enter a whole number of days between 0 and 3650.',
        };
        setFormError(
          hints[String(issue?.path[0])] ?? 'Check the highlighted fields before saving.',
        );
      } else {
        if (original) void recordsQuery.refetch();
        setFormError(error instanceof Error ? error.message : 'Could not save the record.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageHeader
          title={label}
          description={
            kind === 'items'
              ? 'Manage stock item identities and tracking.'
              : 'Manage stock locations.'
          }
        />
        <div className="mb-5 flex flex-wrap gap-2">
          {canReview && !editing && (
            <button
              type="button"
              aria-expanded={showUnits}
              aria-controls="unit-review"
              onClick={() => setShowUnits(!showUnits)}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-navy-900 hover:bg-slate-50"
            >
              {showUnits ? 'Close unit review' : 'Review units'}
            </button>
          )}
          {canCreate && (
            <button
              type="button"
              onClick={() => openForm('new')}
              className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"
            >
              Create {kind === 'items' ? 'item' : 'location'}
            </button>
          )}
        </div>
      </div>
      {canReview && <div id="unit-review">{showUnits && <UnitReview />}</div>}
      {success && (
        <p
          role="status"
          className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800"
        >
          {success}
        </p>
      )}
      {editing && (editing === 'new' ? canCreate : canUpdate) && (
        <Card>
          <h2 className="mb-4 text-lg font-semibold text-slate-900">
            {editing === 'new' ? 'Create' : 'Edit'} {kind === 'items' ? 'item' : 'location'}
          </h2>
          <form onSubmit={(event) => void save(event)} className="grid gap-4 sm:grid-cols-2">
            {kind === 'items' && (
              <>
                <h3 className="font-semibold text-navy-900 sm:col-span-2">Item details</h3>
              </>
            )}
            <label className="text-sm font-medium text-slate-700">
              {kind === 'items' ? 'SKU' : 'Code'}
              <input
                required
                maxLength={80}
                value={draft.code}
                onChange={(event) => setDraft({ ...draft, code: event.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </label>
            <label className="text-sm font-medium text-slate-700">
              Name
              <input
                required
                minLength={2}
                maxLength={160}
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </label>
            <label className="text-sm font-medium text-slate-700">
              Type
              <select
                value={draft.type}
                onChange={(event) => setDraft({ ...draft, type: event.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              >
                {(kind === 'items' ? ITEM_TYPES : LOCATION_TYPES).map((type) => (
                  <option key={type} value={type}>
                    {typeLabel(type)}
                  </option>
                ))}
              </select>
            </label>
            {kind === 'items' && (
              <UnitField
                label="Base unit"
                help="unit-help"
                invalid={Boolean(baseError)}
                value={draft.baseUnit}
                onChange={(baseUnit) => setDraft({ ...draft, baseUnit })}
              />
            )}
            {kind === 'items' && (
              <>
                <div id="unit-help" className="text-sm sm:col-span-2">
                  <p className="text-slate-600">
                    Search by name or code, then choose a suggestion. You can also type your own
                    code for the unit you count in stock. Use the arrow keys and Enter to select.
                  </p>
                  {baseError && <p className="text-red-700">{baseError}</p>}
                  {legacyUnits && (
                    <p className="text-amber-800">
                      Existing units need review. Saving other details keeps those units unchanged.
                    </p>
                  )}
                </div>
                {canCategorize && (
                  <div className="sm:col-span-2">
                    <CategoryPicker
                      key={editing === 'new' ? 'new' : editing.id}
                      value={selected}
                      onChange={(next) => setSelected(next ?? null)}
                    />
                  </div>
                )}
                <label className="text-sm font-medium text-slate-700 sm:col-span-2">
                  Description
                  <textarea
                    maxLength={2000}
                    value={draft.description}
                    onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                    rows={3}
                  />
                </label>
                <fieldset className="space-y-3 rounded-lg border border-slate-200 p-3 sm:col-span-2">
                  <legend className="px-1 text-sm font-semibold text-slate-700">
                    Unit conversions
                  </legend>
                  <p className="text-xs text-slate-600">
                    Enter the unit code alone, for example BUNDLE. In Base quantity enter how many
                    stock units one bundle contains, for example 10. Stock postings use the base
                    unit.
                  </p>
                  <FormulaHelp kind="conversion" />
                  {draft.unitConversions.map((conversion, index) => (
                    <div key={index} className="flex flex-wrap items-start gap-3">
                      <UnitField
                        label={'Conversion unit ' + (index + 1)}
                        invalid={Boolean(rowError(index, 'unit'))}
                        help={'unit-error-' + index}
                        value={conversion.unit}
                        onChange={(unit) =>
                          setDraft({
                            ...draft,
                            unitConversions: draft.unitConversions.map((row, i) =>
                              i === index ? { ...row, unit } : row,
                            ),
                          })
                        }
                      />
                      <label className="min-w-32 flex-1 text-sm text-slate-700">
                        Base quantity {index + 1}
                        <input
                          required
                          inputMode="decimal"
                          aria-invalid={Boolean(rowError(index, 'baseQuantity'))}
                          aria-describedby={'quantity-error-' + index}
                          maxLength={80}
                          value={conversion.baseQuantity}
                          onChange={(event) =>
                            setDraft({
                              ...draft,
                              unitConversions: draft.unitConversions.map((row, rowIndex) =>
                                rowIndex === index
                                  ? { ...row, baseQuantity: event.target.value }
                                  : row,
                              ),
                            })
                          }
                          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setDraft({
                            ...draft,
                            unitConversions: draft.unitConversions.filter(
                              (_, rowIndex) => rowIndex !== index,
                            ),
                          })
                        }
                        className="rounded-lg border border-slate-300 px-3 py-2 text-sm sm:mt-6"
                      >
                        Remove
                      </button>
                      <div className="w-full text-sm text-red-700 empty:hidden" aria-live="polite">
                        <p id={'unit-error-' + index}>{rowError(index, 'unit')}</p>
                        <p id={'quantity-error-' + index}>{rowError(index, 'baseQuantity')}</p>
                      </div>
                      {!baseError &&
                        !rowError(index, 'unit') &&
                        !rowError(index, 'baseQuantity') && (
                          <ConversionPreview
                            key={draft.unitConversions.length + '-' + index}
                            index={index}
                            unit={conversion.unit.trim().toUpperCase()}
                            factor={conversion.baseQuantity.trim()}
                            base={draft.baseUnit.trim().toUpperCase()}
                            serial={draft.trackSerial}
                          />
                        )}
                    </div>
                  ))}
                  <button
                    type="button"
                    disabled={draft.unitConversions.length >= 20}
                    onClick={() =>
                      setDraft({
                        ...draft,
                        unitConversions: [...draft.unitConversions, { unit: '', baseQuantity: '' }],
                      })
                    }
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:opacity-50"
                  >
                    Add unit conversion
                  </button>
                </fieldset>
                <PurchaseFields
                  key={original?.id ?? 'new'}
                  item={draft}
                  disabled={busy}
                  needsConfirmation={needsConfirmation}
                  onUnit={(preferredPurchaseUnit) => {
                    setConfirmedPack(packKey);
                    setDraft({ ...draft, preferredPurchaseUnit });
                    setFormError(null);
                  }}
                  onSplit={(allowFractionalPacks) => setDraft({ ...draft, allowFractionalPacks })}
                />
                <div className="sm:col-span-2">
                  <h3 className="font-semibold text-navy-900">Replenishment (optional)</h3>
                  <p id="reorder-guide" className="mt-1 text-sm text-slate-600">
                    Reorder level is when to buy more. Reorder quantity is how much to buy. Lead
                    time is the number of days you expect delivery to take. These settings do not
                    place orders.
                  </p>
                </div>
                <label className="text-sm font-medium text-slate-700">
                  Reorder level (base units)
                  <input
                    aria-describedby="reorder-guide"
                    inputMode="decimal"
                    value={draft.reorderLevel}
                    onChange={(event) => setDraft({ ...draft, reorderLevel: event.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </label>
                <label className="text-sm font-medium text-slate-700">
                  Reorder quantity (base units)
                  <input
                    aria-describedby="reorder-guide"
                    inputMode="decimal"
                    value={draft.reorderQty}
                    onChange={(event) => setDraft({ ...draft, reorderQty: event.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </label>
                <label className="text-sm font-medium text-slate-700">
                  Lead time (days)
                  <input
                    aria-describedby="reorder-guide"
                    type="number"
                    min={0}
                    max={3650}
                    step={1}
                    value={draft.leadTimeDays}
                    onChange={(event) => setDraft({ ...draft, leadTimeDays: event.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </label>
              </>
            )}
            {kind === 'items' && (
              <details
                key={original?.id ?? 'new'}
                open={Boolean(original?.trackSerial || original?.trackBatch)}
                className="sm:col-span-2"
              >
                <summary className="cursor-pointer font-semibold text-navy-900">
                  Advanced tracking (optional)
                  {draft.trackSerial || draft.trackBatch ? ' - enabled' : ''}
                </summary>
                <div className="mt-2 flex flex-wrap items-center gap-5 text-sm text-slate-700">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={draft.trackSerial}
                      onChange={(event) =>
                        setDraft({ ...draft, trackSerial: event.target.checked })
                      }
                    />
                    Track serial numbers
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={draft.trackBatch}
                      onChange={(event) => setDraft({ ...draft, trackBatch: event.target.checked })}
                    />
                    Track batches
                  </label>
                </div>
              </details>
            )}
            {editing !== 'new' && (
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={draft.isActive}
                  onChange={(event) => setDraft({ ...draft, isActive: event.target.checked })}
                />
                Active
              </label>
            )}
            {formError && (
              <p role="alert" className="text-sm text-red-700 sm:col-span-2">
                {formError}
              </p>
            )}
            <div className="flex gap-2 sm:col-span-2">
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {busy ? 'Saving…' : 'Save'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setEditing(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm"
              >
                Cancel
              </button>
            </div>
          </form>
        </Card>
      )}
      <Card>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setSearch(searchInput.trim());
            setCursors([]);
          }}
          className="mb-4 flex flex-wrap items-end gap-3"
        >
          <CatalogSearch
            label={kind}
            value={searchInput}
            onChange={setSearchInput}
            hint={kind === 'items' ? 'SKU or item name' : 'Code or location name'}
          />
          {kind === 'items' && (
            <label className="text-sm font-medium text-slate-700">
              Item type
              <select
                value={itemType}
                onChange={(event) => {
                  setItemType(event.target.value);
                  setCursors([]);
                }}
                className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2"
              >
                <option value="">All types</option>
                {ITEM_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {typeLabel(type)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="text-sm font-medium text-slate-700">
            Status
            <select
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setCursors([]);
              }}
              className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2"
            >
              <option value="all">All</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </label>
          <button
            type="submit"
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium"
          >
            Search
          </button>
        </form>
        {canCategorize && (
          <div className="mb-4">
            <CategoryPicker
              filter
              value={categoryFilter}
              onChange={(next) => {
                setCategoryFilter(next);
                setCursors([]);
              }}
            />
          </div>
        )}
        {recordsQuery.isPending ? (
          <p role="status" className="py-8 text-center text-sm text-slate-500">
            Loading {label.toLowerCase()}…
          </p>
        ) : recordsQuery.isError ? (
          <p role="alert" className="py-8 text-center text-sm text-red-700">
            Could not load {label.toLowerCase()}.{' '}
            <button type="button" onClick={() => void recordsQuery.refetch()} className="underline">
              Retry
            </button>
          </p>
        ) : records.length === 0 ? (
          <CatalogEmpty
            label={kind}
            canCreate={canCreate}
            filtered={Boolean(search || itemType || filterId || status !== 'all' || cursors.length)}
            clear={() => {
              setSearchInput('');
              setSearch('');
              setStatus('all');
              setItemType('');
              setCategoryFilter(undefined);
              setCursors([]);
            }}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th scope="col" className="pb-3">
                    {kind === 'items' ? 'SKU' : 'Code'}
                  </th>
                  <th scope="col" className="pb-3">
                    Name
                  </th>
                  <th scope="col" className="pb-3">
                    Type
                  </th>
                  {kind === 'items' && (
                    <th scope="col" className="pb-3">
                      Base unit
                    </th>
                  )}
                  {kind === 'items' && (
                    <th scope="col" className="pb-3">
                      Buy in
                    </th>
                  )}
                  {canCategorize && (
                    <th scope="col" className="pb-3">
                      Category
                    </th>
                  )}
                  <th scope="col" className="pb-3">
                    Status
                  </th>
                  <th scope="col" className="pb-3 text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {records.map((record) => (
                  <tr key={record.id} className="border-b border-slate-100">
                    <td className="py-3 font-medium">
                      {'sku' in record ? record.sku : record.code}
                    </td>
                    <td className="py-3">{record.name}</td>
                    <td className="py-3">{typeLabel(record.type)}</td>
                    {'baseUnit' in record && <td className="py-3">{record.baseUnit}</td>}
                    {'sku' in record && (
                      <td className="max-w-36 py-3 [overflow-wrap:anywhere]">
                        {record.preferredPurchaseUnit ?? 'Stock unit'}
                        {record.allowFractionalPacks && (
                          <span className="block text-xs text-slate-600">
                            Partial packs allowed
                          </span>
                        )}
                      </td>
                    )}
                    {canCategorize && 'sku' in record && (
                      <td className="max-w-52 break-words py-3 pr-3">
                        {record.category
                          ? record.category.name + (record.category.isActive ? '' : ' (inactive)')
                          : record.categoryId
                            ? 'Unavailable category'
                            : 'Uncategorized'}
                      </td>
                    )}
                    <td className="py-3">
                      <StatusBadge tone={record.isActive ? 'success' : 'neutral'}>
                        {record.isActive ? 'Active' : 'Inactive'}
                      </StatusBadge>
                    </td>
                    <td className="py-3 text-right">
                      {canUpdate && (
                        <button
                          type="button"
                          onClick={() => openForm(record)}
                          className="font-medium text-blue-700 hover:underline"
                          aria-label={`Edit ${record.name}`}
                        >
                          Edit
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-4 text-sm">
          <span>Page {cursors.length + 1}</span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={cursors.length === 0 || recordsQuery.isFetching}
              onClick={() => setCursors(cursors.slice(0, -1))}
              className="rounded-lg border border-slate-300 px-3 py-1.5 disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={records.length < PAGE_SIZE || recordsQuery.isFetching}
              onClick={() => {
                const last = records.at(-1);
                if (last) setCursors([...cursors, last.id]);
              }}
              className="rounded-lg border border-slate-300 px-3 py-1.5 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </Card>
    </>
  );
}
