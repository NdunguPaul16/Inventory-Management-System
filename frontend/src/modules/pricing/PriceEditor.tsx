import { useState, type FormEvent } from 'react';
import {
  customerPage,
  pricingDay,
  priceCommand,
  pricePage,
  priceResult,
  saleOptions,
  saleUnits,
  type PriceRecord,
  type PricingDefinition,
  type SaleItem,
  type SaleCustomer,
} from '@ims/shared';
import { useAuth } from '../auth/auth-context';
import { ApiRequestError } from '../../lib/api';
import { Card } from '../../components/Card';
import { DraftPicker } from '../sales/DraftPicker';
import { field, primary, secondary, problem } from '../sales/display';

export type Edit = { kind: PricingDefinition['kind']; row?: PriceRecord; toggle?: boolean };
export function PriceEditor({
  edit,
  cancel,
  done,
}: {
  edit: Edit;
  cancel: () => void;
  done: () => void;
}) {
  const { authorizedRequest } = useAuth();
  const { kind, row, toggle } = edit;
  const prior = row?.definition;
  const price = prior?.kind === 'price' ? prior : null;
  const list = prior?.kind === 'list' ? prior : null;
  const member = prior?.kind === 'assignment' ? prior : null;
  const [requestId] = useState(() => crypto.randomUUID());
  const [name, setName] = useState(list?.name ?? '');
  const [channel, setChannel] = useState(list?.channel ?? 'Retail');
  const [scope, setScope] = useState(price?.scope ?? 'default');
  const [amount, setAmount] = useState(price?.amount ?? '');
  const [start, setStart] = useState(() => price?.start ?? pricingDay(new Date()));
  const [end, setEnd] = useState(price?.end ?? '');
  const [item, setItem] = useState<SaleItem>();
  const [unit, setUnit] = useState(price?.unit ?? '');
  const [customer, setCustomer] = useState<SaleCustomer>();
  const [group, setGroup] = useState<PriceRecord>();
  const [picker, setPicker] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const action = toggle ? (prior?.active ? 'Retire' : 'Activate') : prior ? 'Edit' : 'Create';
  const label =
    kind === 'price'
      ? 'selling price'
      : kind === 'assignment'
        ? 'customer assignment'
        : 'price list';
  function close() {
    setPicker('');
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || picker) return;
    const selected = scope === 'customer' ? customer?.id : scope === 'list' ? group?.id : null;
    const definition =
      toggle && prior
        ? { ...prior, active: !prior.active }
        : kind === 'price'
          ? {
              kind,
              scope,
              targetId: price ? price.targetId : selected,
              itemId: price?.itemId ?? item?.id,
              unit,
              currency: 'KES',
              amount,
              start,
              end: end || null,
              active: true,
            }
          : kind === 'list'
            ? { kind, name, channel, active: list?.active ?? true }
            : {
                kind,
                customerId: member?.customerId ?? customer?.id,
                listId: group?.id ?? member?.listId,
                active: true,
              };
    const body = priceCommand.safeParse({
      requestId,
      definition,
      ...(item && { itemUpdatedAt: item.updatedAt }),
      ...(row && { previous: { id: row.id, version: row.version } }),
    });
    if (!body.success) {
      setError(
        kind === 'price'
          ? 'Choose the item, selling unit and price target. Check the positive KES amount and date range.'
          : kind === 'assignment'
            ? 'Choose a customer and an active price list.'
            : 'Enter a valid price list name.',
      );
      return;
    }
    setBusy(true);
    setError('');
    try {
      await authorizedRequest('/sales/pricing', priceResult, { method: 'POST', body: body.data });
      done();
    } catch (e) {
      setError(e instanceof ApiRequestError && e.status === 409 ? e.message : problem(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title={action + ' ' + label}>
      <div className="space-y-4 text-sm [overflow-wrap:anywhere]">
        {row && (
          <p>
            {row.label} · {row.target} · Version {row.version}
          </p>
        )}
        {toggle ? (
          <p>
            {prior?.active
              ? 'This entry will stop applying. Check fallback prices before saving.'
              : 'This entry will apply again under its current terms.'}{' '}
            Earlier versions will remain available.
          </p>
        ) : (
          <>
            {kind === 'price' && !price && (
              <>
                <label className="block">
                  Applies to
                  <select
                    className={field}
                    value={scope}
                    onChange={(e) => {
                      setScope(e.target.value as typeof scope);
                      close();
                    }}
                  >
                    <option value="default">Item default</option>
                    <option value="list">Price list</option>
                    <option value="customer">One customer</option>
                  </select>
                </label>
                <button disabled={busy} className={secondary} onClick={() => setPicker('items')}>
                  {item ? item.sku + ' · ' + item.name + ' · Change item' : 'Choose item'}
                </button>
              </>
            )}
            {!prior && (kind === 'assignment' || scope === 'customer') && (
              <button disabled={busy} className={secondary} onClick={() => setPicker('customers')}>
                {customer
                  ? customer.name + ' · ' + customer.customerNo + ' · Change customer'
                  : 'Choose customer'}
              </button>
            )}
            {(kind === 'assignment' || (!prior && scope === 'list')) && (
              <button disabled={busy} className={secondary} onClick={() => setPicker('lists')}>
                {group
                  ? group.label + ' · Change list'
                  : member
                    ? 'Change list'
                    : 'Choose price list'}
              </button>
            )}
            {picker === 'items' && (
              <DraftPicker<SaleItem>
                label="items"
                placeholder="SKU or item name"
                fetchPage={async (q, cursor, signal) => {
                  const r = await authorizedRequest('/sales/pricing/items', saleOptions, {
                    method: 'POST',
                    body: { q, cursor, limit: 8 },
                    signal,
                  });
                  return { rows: r.data, next: r.meta.next };
                }}
                describe={(i) => i.sku + ' · ' + i.name + ' · ' + i.baseUnit}
                choose={(i) => {
                  setItem(i);
                  setUnit(saleUnits(i)[0] ?? '');
                  close();
                }}
                cancel={close}
              />
            )}
            {picker === 'customers' && (
              <DraftPicker<SaleCustomer>
                label="customers"
                placeholder="Name or customer number"
                fetchPage={async (q, cursor, signal) => {
                  const r = await authorizedRequest('/customers/search', customerPage, {
                    method: 'POST',
                    body: { q, cursor, limit: 8, status: 'active' },
                    signal,
                  });
                  return { rows: r.data.filter((c) => c.isActive), next: r.meta.nextCursor };
                }}
                describe={(c) => c.name + ' · ' + c.customerNo}
                choose={(c) => {
                  setCustomer(c);
                  close();
                }}
                cancel={close}
              />
            )}
            {picker === 'lists' && (
              <DraftPicker<PriceRecord>
                label="lists"
                placeholder="List name"
                fetchPage={async (q, cursor, signal) => {
                  const page = Number(cursor ?? 1);
                  const r = await authorizedRequest('/sales/pricing/search', pricePage, {
                    method: 'POST',
                    body: { q, kind: 'list', active: true, page },
                    signal,
                  });
                  return { rows: r.data, next: r.meta.more ? String(page + 1) : null };
                }}
                describe={(l) => l.label + ' · ' + l.target}
                choose={(l) => {
                  setGroup(l);
                  close();
                }}
                cancel={close}
              />
            )}
          </>
        )}
        <form onSubmit={submit}>
          <fieldset disabled={busy || !!picker} className="min-w-0 space-y-4">
            {!toggle && kind === 'price' && (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  {price ? (
                    <p>Per {unit}</p>
                  ) : (
                    <label>
                      Selling unit
                      <select
                        className={field}
                        required
                        value={unit}
                        onChange={(e) => setUnit(e.target.value)}
                      >
                        {item ? (
                          saleUnits(item).map((u) => <option key={u}>{u}</option>)
                        ) : (
                          <option value="">Choose an item first</option>
                        )}
                      </select>
                    </label>
                  )}
                  <label>
                    Price in KES
                    <input
                      className={field}
                      inputMode="decimal"
                      required
                      maxLength={17}
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                    />
                  </label>
                  <label>
                    Start date
                    <input
                      className={field}
                      type="date"
                      required
                      value={start}
                      onChange={(e) => setStart(e.target.value)}
                    />
                  </label>
                  <label>
                    End date (optional)
                    <input
                      className={field}
                      type="date"
                      min={start}
                      value={end}
                      onChange={(e) => setEnd(e.target.value)}
                    />
                  </label>
                </div>
                <p>
                  Both dates include the full Nairobi day. Leave the end blank for an ongoing price.
                </p>
              </>
            )}
            {!toggle && kind === 'list' && (
              <div className="grid gap-3 sm:grid-cols-2">
                <label>
                  List name
                  <input
                    className={field}
                    required
                    maxLength={100}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <label>
                  List type
                  <select
                    className={field}
                    value={channel}
                    onChange={(e) => setChannel(e.target.value as typeof channel)}
                  >
                    <option>Retail</option>
                    <option>Wholesale</option>
                  </select>
                </label>
              </div>
            )}
            {!toggle && kind === 'assignment' && (
              <p>One active list per customer. A valid individual price takes priority.</p>
            )}
            {error && (
              <p role="alert" className="text-red-700">
                {error}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button className={primary}>
                {busy ? 'Saving…' : toggle ? 'Confirm ' + action.toLowerCase() : 'Save ' + label}
              </button>
              <button className={secondary} type="button" onClick={cancel}>
                Cancel
              </button>
            </div>
          </fieldset>
        </form>
      </div>
    </Card>
  );
}
