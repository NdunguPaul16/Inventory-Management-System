import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { pickingPermissions, commercialRights as rights, type DeliveryNote } from '@ims/shared';
import { deliveryWorkbook } from '../src/modules/sales/delivery-workbook';
import { correctionWorkbook } from '../src/modules/sales/correction-workbook';
import { returnWorkbook } from '../src/modules/sales/return-workbook';
import { unzipSync, strFromU8 } from 'fflate';
import {
  healthBody,
  jsonResponse,
  lazyRouteWait,
  renderRoute,
  sessionBody,
  testUser,
} from './utils';

const site = { id: 'a'.repeat(24), code: 'WEST', name: 'West store' };
const row = {
  id: 'b'.repeat(24),
  number: 'SO-2026-00001',
  warehouse: site.name,
  confirmedAt: '2026-12-20T08:00:00.000Z',
  customer: { name: 'Sample shop', customerNo: 'CUS-2026-00001' },
  progress: 'Awaiting delivery',
  evidence: 'unavailable',
};
const line = {
  name: 'Cable',
  sku: 'AB',
  unit: 'ROLL',
  quantity: '1',
  baseQuantity: '10',
  baseUnit: 'M',
  factor: '10',
  delivered: null,
  outstanding: '10',
  onHand: '10',
  reserved: '0.125',
  available: '9.875',
  covered: '9.875',
  shortage: '0.125',
  trackBatch: true,
  trackSerial: false,
};
const page = (data = [row], next: string | null = null) =>
  jsonResponse(200, { data, sites: [site], next });
const detail = () =>
  jsonResponse(200, {
    data: {
      ...row,
      draftNumber: 'SD-2026-00001',
      version: 2,
      lines: [
        line,
        {
          ...line,
          name: 'Tools',
          sku: 'TW',
          trackBatch: false,
          trackSerial: true,
          unit: 'PCS',
          baseUnit: 'PCS',
          factor: '1',
          baseQuantity: '1',
          outstanding: '1',
          reserved: '0',
          available: '10',
          covered: '1',
          shortage: '0',
        },
      ],
    },
  });
function start(
  respond: (url: string, body: Record<string, string>) => Response | Promise<Response>,
  permissions: string[] = [...pickingPermissions],
  eligible = false,
) {
  const user = { ...testUser(permissions), ...(eligible && { advancedExperience: true as const }) };
  const mock = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === '/api/v1/auth/refresh') return jsonResponse(200, sessionBody(user));
    if (url === '/api/v1/auth/me') return jsonResponse(200, { data: user, meta: {} });
    if (url === '/api/v1/health') return jsonResponse(200, healthBody());
    return respond(url, JSON.parse(String(options?.body ?? '{}')));
  });
  vi.stubGlobal('fetch', mock);
  renderRoute('/sales/picking', 60000);
  return mock;
}
const button = (name: string) => screen.getByRole('button', { name });
const preview = 'Preview picking for ' + row.number;
it('retains stock warnings, unsaved quantities and serials through both experiences with no submission', async () => {
  const actor = userEvent.setup();
  const mock = start(
    (url) =>
      url.endsWith('/search')
        ? page()
        : url.includes('/deliveries/')
          ? jsonResponse(200, { data: null })
          : detail(),
    [...pickingPermissions, rights.deliveryRead, rights.deliveryCreate],
    true,
  );
  await actor.click(await screen.findByRole('button', { name: preview }, lazyRouteWait));
  await actor.click(await screen.findByRole('button', { name: 'Prepare delivery' }));
  const amount = screen.getByLabelText('Plan line 1 (ROLL)');
  const serial = screen.getByLabelText(/Serial numbers for line 2/);
  await actor.type(serial, 'S001');
  await actor.clear(amount);
  await actor.type(amount, '0.5');
  const before = mock.mock.calls.length;
  for (const mode of ['Advanced', 'Simple']) {
    await actor.click(screen.getByRole('radio', { name: mode }));
    expect(amount).toHaveAttribute('aria-invalid', 'true');
    expect(amount).toHaveValue('0.5');
    expect(serial).toHaveValue('S001');
    expect(screen.getByText('Short by 0.125 M')).toBeVisible();
    expect(screen.getByText('Batch reference required')).toBeVisible();
    expect(screen.getByText('Serial number required for each unit')).toBeVisible();
    expect(screen.getByText('Order references').closest('details')?.open).toBe(mode === 'Advanced');
    expect(screen.getByText('Quantity breakdown · AB').closest('details')?.open).toBe(
      mode === 'Advanced',
    );
    expect(screen.getByRole('main')).not.toHaveTextContent(/KES|margin|cost|profit/i);
  }
  await actor.clear(amount);
  await actor.type(amount, '1');
  for (const mode of ['Advanced', 'Simple']) {
    await actor.click(screen.getByRole('radio', { name: mode }));
    expect(screen.getByText('Planned base quantity 10 M')).toBeVisible();
    expect(serial).toBeVisible();
    expect(serial).toHaveValue('S001');
  }
  expect(mock).toHaveBeenCalledTimes(before);
});
it('retains delivery search, warehouse and cursor and cannot turn a preview grant into draft access', async () => {
  const actor = userEvent.setup();
  const mock = start(
    (url, body) => (url.endsWith('/search') ? page([row], body.cursor ? null : row.id) : detail()),
    undefined,
    true,
  );
  await screen.findByRole('button', { name: preview }, lazyRouteWait);
  await actor.selectOptions(screen.getByLabelText('Warehouse'), site.id);
  await actor.type(screen.getByLabelText('Order number'), 'SO-');
  await actor.click(button('Search deliveries'));
  await actor.click(await screen.findByRole('button', { name: 'More orders' }));
  await screen.findByRole('button', { name: 'Previous orders' });
  const before = mock.mock.calls.length;
  await actor.click(screen.getByRole('radio', { name: 'Advanced' }));
  expect(screen.getByText(/Confirmed .* EAT/)).toBeVisible();
  expect(button('Previous orders')).toBeVisible();
  expect(screen.getByLabelText('Warehouse')).toHaveValue(site.id);
  expect(screen.getByLabelText('Order number')).toHaveValue('SO-');
  expect(mock).toHaveBeenCalledTimes(before);
  await actor.click(button(preview));
  expect(await screen.findByText('1 ROLL = 10 M at confirmation')).toBeVisible();
  expect(screen.queryByRole('button', { name: /Prepare delivery|Post issue/ })).toBeNull();
});
it.each(
  [['*'], ['sales.orders.read'], ['sales.*'], pickingPermissions.slice(0, 3)].map((p) => [p]),
)('denies navigation and requests without all exact grants %j', async (permissions) => {
  const mock = start(() => page(), permissions!);
  await screen.findByRole('heading', { name: 'Access denied' }, lazyRouteWait);
  expect(screen.queryByRole('link', { name: 'Sales deliveries' })).toBeNull();
  expect(mock.mock.calls.some(([url]) => url.includes('/picking'))).toBe(false);
});
it('keeps shortages and tracking visible, expands details and discards stale results on denial', async () => {
  let denied = false;
  start((url) => (url.endsWith('/search') ? page() : denied ? jsonResponse(403, {}) : detail()));
  const user = userEvent.setup();
  const open = await screen.findByRole('button', { name: preview }, lazyRouteWait);
  open.focus();
  expect(screen.getByRole('link', { name: 'Sales deliveries' })).toHaveAttribute(
    'href',
    '/sales/picking',
  );
  await user.keyboard('{Enter}');
  await screen.findByText('Short by 0.125 M');
  expect(screen.getByText('Batch reference required')).toBeVisible();
  expect(screen.getByText('Serial number required for each unit')).toBeVisible();
  expect(screen.getByText(/does not reserve stock/)).toBeVisible();
  expect(screen.getAllByText(/Delivered unavailable/, { selector: 'p' })[0]!.textContent).toContain(
    '1 ROLL',
  );
  await user.click(screen.getAllByText('Stock and conversion details')[0]!);
  expect(screen.getByText('1 ROLL = 10 M at confirmation')).toBeVisible();
  expect(screen.getByText(/On hand 10 M/)).toBeVisible();
  denied = true;
  await user.click(button('Refresh stock'));
  await screen.findByText(/Access denied/);
  expect(screen.queryByText('Short by 0.125 M')).toBeNull();
});
it('applies filters before paging, retains criteria after a preview and clears the cursor', async () => {
  const sent: Record<string, string>[] = [];
  start((url, body) => {
    if (!url.endsWith('/search')) return detail();
    sent.push(body);
    return body.progress === 'Fully delivered'
      ? page([])
      : page([row], body.cursor ? null : row.id);
  });
  const user = userEvent.setup();
  await screen.findByRole('button', { name: preview }, lazyRouteWait);
  expect(sent[0]?.progress).toBe('Outstanding');
  await user.type(screen.getByLabelText('Customer name or reference'), 'Sam');
  await user.type(screen.getByLabelText('Order number'), 'SO-');
  await user.selectOptions(screen.getByLabelText('Warehouse'), site.id);
  await user.click(button('Search deliveries'));
  await user.click(await screen.findByRole('button', { name: 'More orders' }));
  await screen.findByRole('button', { name: 'Previous orders' });
  expect(sent.at(-1)).toMatchObject({
    customer: 'Sam',
    order: 'SO-',
    warehouseId: site.id,
    cursor: row.id,
  });
  await user.click(button(preview));
  await screen.findByText(/Short by/);
  await user.click(button('Back to deliveries'));
  await screen.findByRole('button', { name: 'Previous orders' });
  expect(screen.getByLabelText('Order number')).toHaveValue('SO-');
  await user.selectOptions(screen.getByLabelText('Delivery status'), 'Fully delivered');
  await user.click(button('Search deliveries'));
  await screen.findByText(/No matching deliveries/);
  expect(sent.at(-1)?.cursor).toBeUndefined();
  await user.click(button('Clear filters'));
  await screen.findByRole('button', { name: preview });
  expect(sent.at(-1)).toEqual(sent[0]);
});
const note: DeliveryNote = {
  number: 'DN-2026-00001',
  status: 'Draft',
  version: 1,
  savedAt: row.confirmedAt,
  content: {
    ...row,
    progress: 'Awaiting delivery',
    evidence: 'unavailable',
    draftNumber: 'SD-2026-00001',
    version: 2,
    lines: [
      {
        line: 1,
        name: '=1+1',
        sku: 'AB',
        quantity: '2',
        factor: '10',
        unit: 'ROLL',
        baseUnit: 'M',
        baseQuantity: '20',
        trackBatch: true,
        trackSerial: false,
        delivered: null,
        outstanding: '20',
        planned: '1',
        plannedBase: '10',
        remaining: '10',
        serials: [],
        batches: [{ batch: 'Sample lot', quantity: '10' }],
      },
    ],
  },
};
it('keeps draft formulas editable and isolates text and excessive precision', () => {
  const xml = strFromU8(unzipSync(deliveryWorkbook(note))['xl/worksheets/sheet1.xml']!);
  expect(xml).toContain('<f>D7*E7</f>');
  expect(xml).toContain('<f>H7-F7</f>');
  expect(xml).toContain('>=1+1</t>');
  expect(xml).not.toContain('<f>1+1');
  expect(xml).toContain('DRAFT DELIVERY NOTE');
  expect(xml).toContain('Saved remainder');
  const tooPrecise = structuredClone(note);
  tooPrecise.content.lines[0]!.planned = '0.1234567890123456';
  expect(() => deliveryWorkbook(tooPrecise)).toThrow(RangeError);
});
const posted = {
  ...note,
  status: 'Posted' as const,
  postedAt: note.savedAt,
  checkedAt: note.savedAt,
  progress: 'Partially delivered' as const,
  movements: [{ line: 1, reference: 'STK-2026-00001', quantity: '10' }],
};
it('keeps posted Excel formulas separate from recorded amounts, costs and untrusted labels', () => {
  const xml = strFromU8(unzipSync(deliveryWorkbook(posted))['xl/worksheets/sheet1.xml']!);
  for (const value of [
    'POSTED DELIVERY NOTE',
    'STK-2026-00001',
    '<f>D7*E7</f>',
    '<f>H7-F7</f>',
    'r="K7" s="3"><v>10</v>',
    '>=1+1</t>',
  ])
    expect(xml).toContain(value);
  expect(xml.replaceAll('<pageMargins ', '<')).not.toMatch(/<f>1\+1|cost|margin|profit|KES|draft/i);
});
it('allows scoped history alone without pricing, print, Excel, draft access or posting controls', async () => {
  const user = userEvent.setup();
  const calls: string[] = [];
  start(
    (url) => {
      calls.push(url);
      if (url.endsWith('/posted')) return jsonResponse(200, { data: [posted], check: null });
      return url.endsWith('/search') ? page() : detail();
    },
    [...pickingPermissions, rights.issued],
  );
  await user.click(await screen.findByRole('button', { name: preview }, lazyRouteWait));
  await user.click(await screen.findByText(/Posted DN-/));
  expect(screen.getByText(/Issued 1 ROLL/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Delivery corrections' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Customer returns' })).toBeNull();
  expect(
    screen.queryByRole('button', {
      name: /issue|Prepare delivery|Verify FIFO|Print posted|Export posted/i,
    }),
  ).toBeNull();
  expect(calls.some((url) => url.endsWith('/deliveries/' + row.id))).toBe(false);
});
it('exports original quantities and movement references separately from editable restoration formulas', () => {
  const xml = strFromU8(
    unzipSync(
      correctionWorkbook({
        number: note.number,
        version: 1,
        reference: 'DR-2026-00007',
        revision: 3,
        at: note.savedAt,
        order: row.number,
        warehouse: site.name,
        status: 'Posted',
        reason: '=1+1',
        decisionReason: 'Checked',
        expiresAt: note.savedAt,
        beforeDispatch: true,
        movements: [{ reference: 'STK-2026-00003', line: 1, quantity: '10' }],
        lines: [
          {
            line: 1,
            original: 'STK-2026-00001',
            issued: '1',
            before: '10',
            quantity: '1',
            restore: '10',
            left: '0',
            factor: '10',
            sku: 'AB',
            name: 'Cable',
            unit: 'ROLL',
            baseUnit: 'M',
            serials: [],
            batches: [{ batch: 'Example', quantity: '10' }],
          },
        ],
      }),
    )['xl/worksheets/sheet1.xml']!,
  );
  for (const value of [
    '<f>D7*E7</f>',
    '<f>H7-F7</f>',
    'r="K7" s="3"><v>10</v>',
    'STK-2026-00003',
    'STK-2026-00001',
    '>=1+1</t>',
  ])
    expect(xml).toContain(value);
  expect(xml.replaceAll('<pageMargins ', '<')).not.toMatch(/<f>1\+1|cost|profit|margin|KES/i);
});
it('guides corrections with whole units, dispatch attestation and rechecks access before a request', async () => {
  const user = userEvent.setup();
  start(
    (url, body) => {
      if (url.endsWith('/posted')) return jsonResponse(200, { data: [posted], check: null });
      if (url.endsWith('/corrections'))
        return body.action === 'history'
          ? jsonResponse(200, { data: [], remaining: [{ line: 1, quantity: '1', base: '10' }] })
          : jsonResponse(403, {});
      return url.endsWith('/search') ? page() : detail();
    },
    [...pickingPermissions, rights.issued, rights.reversalRead, rights.reversalRequest],
  );
  await user.click(await screen.findByRole('button', { name: preview }, lazyRouteWait));
  await user.click(await screen.findByText(/Posted DN-/));
  await user.click(button('Delivery corrections'));
  const input = await screen.findByLabelText('Correct line 1 (ROLL)');
  await user.clear(input);
  await user.type(input, '0.5');
  expect(input).toHaveAttribute('aria-invalid', 'true');
  await user.click(button('Use all remaining quantities'));
  await user.type(screen.getByLabelText(/Correction reason/), 'Mistake');
  expect(button('Review correction')).toBeDisabled();
  await user.click(screen.getByRole('checkbox', { name: /not been dispatched/ }));
  await user.click(button('Review correction'));
  await screen.findByText(/Corrections unavailable/);
  expect(screen.queryByLabelText(/Correction reason/)).toBeNull();
});
const returned = {
  row: 1,
  line: 1,
  sku: line.sku,
  name: '=1+1',
  available: '10',
  unit: line.unit,
  baseUnit: line.baseUnit,
  factor: line.factor,
  batch: 'Original batch',
  serial: null,
};
const handover = { at: note.savedAt, reference: 'HO-1' };
it('keeps custody and held formulas editable while preserving original saleable amounts and safe text', () => {
  const copy = {
    ...{ number: posted.number, version: posted.version },
    reference: 'RT-2026-00001',
    revision: 5,
    status: 'Posted' as const,
    at: note.savedAt,
    order: row.number,
    customer: row.customer,
    origin: site,
    destination: site,
    handover,
    reason: 'Box exchanged',
    discrepancy: null,
    inspection: 'Part damaged',
    decisionReason: 'Reviewed',
    expiresAt: note.savedAt,
    lines: [
      {
        ...returned,
        requested: '10',
        received: '10',
        condition: { row: 1, restock: '7', quarantine: '1', damaged: '2' },
      },
    ],
    movements: [{ ...posted.movements[0]!, quantity: '7' }],
    settlement: 'Separate decision required' as const,
  };
  const xml = strFromU8(unzipSync(returnWorkbook(copy))['xl/worksheets/sheet1.xml']!);
  for (const s of [
    '<f>D7-SUM(E7:G7)</f>',
    '<f>SUM(F7:G7)</f>',
    'r="K7" s="3"><v>7</v>',
    'Original batch',
    '=1+1',
  ])
    expect(xml).toContain(s);
  expect(xml.replaceAll('<pageMargins ', '<')).not.toMatch(/<f>1\+1|cost|profit|margin|KES/i);
  expect(() =>
    returnWorkbook({ ...copy, lines: [{ ...copy.lines[0]!, received: '1.1234567890123456' }] }),
  ).toThrow(RangeError);
});
it('requires handover, guides a keyboard return in base units and clears access on denial', async () => {
  const user = userEvent.setup();
  let ready = false;
  start(
    (url, body) => {
      if (url.endsWith('/posted')) return jsonResponse(200, { data: [posted], check: null });
      if (url.endsWith('/returns'))
        return body.action === 'history'
          ? jsonResponse(200, {
              data: [],
              remaining: ready ? [returned] : [],
              sites: [site],
              handover: ready ? handover : null,
              binding: 'a'.repeat(64),
            })
          : jsonResponse(403, {});
      return url.endsWith('/search') ? page() : detail();
    },
    [...pickingPermissions, rights.issued, rights.returnRead, rights.returnRequest],
  );
  await user.click(await screen.findByRole('button', { name: preview }, lazyRouteWait));
  await user.click(await screen.findByText(/Posted DN-/));
  button('Customer returns').focus();
  await user.keyboard('{Enter}');
  await screen.findByText(/Waiting for verified customer handover/);
  expect(screen.queryByLabelText(/Return quantity/)).toBeNull();
  ready = true;
  await user.click(button('Reload returns'));
  await user.type(await screen.findByLabelText('Return quantity 1 (M)'), '1.5');
  await user.type(screen.getByLabelText(/Return reason/), 'Broken seal');
  await user.click(button('Request return'));
  await screen.findByText(/Customer returns unavailable/);
  expect(screen.queryByLabelText(/Return reason/)).toBeNull();
});
it('requires a separate confirmation and keeps uncertain retries on the same request', async () => {
  const user = userEvent.setup(),
    keys: string[] = [];
  const check = {
    number: note.number,
    version: note.version,
    checkId: crypto.randomUUID(),
    checkedAt: note.savedAt,
    expiresAt: '2099-01-01T00:00:00.000Z',
  };
  start(
    (url, body) => {
      if (url.endsWith('/posted')) return jsonResponse(200, { data: [], check });
      if (url.endsWith('/issue')) {
        keys.push(body.requestId!);
        return jsonResponse(503, {});
      }
      if (url.includes('/deliveries/')) return jsonResponse(200, { data: note });
      return url.endsWith('/search') ? page() : detail();
    },
    [...pickingPermissions, rights.issued, rights.issue, rights.deliveryRead],
  );
  await user.click(await screen.findByRole('button', { name: preview }, lazyRouteWait));
  await user.click(await screen.findByRole('button', { name: 'Review stock issue' }));
  await user.click(button('Cancel issue'));
  expect(keys).toHaveLength(0);
  await user.click(button('Review stock issue'));
  await user.click(button('Confirm stock issue'));
  await screen.findByText(/Result uncertain/);
  await user.click(button('Confirm stock issue'));
  await screen.findByText(/Result uncertain/);
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
});
it('shows revision history without giving a draft reader edit, check or copy rights', async () => {
  const actor = userEvent.setup();
  start(
    (url) =>
      url.endsWith('/search')
        ? page()
        : url.includes('/deliveries/')
          ? jsonResponse(200, { data: url.endsWith('/1') ? note : { ...note, version: 2 } })
          : detail(),
    [...pickingPermissions, rights.deliveryRead],
  );
  await actor.click(await screen.findByRole('button', { name: preview }, lazyRouteWait));
  await screen.findByText(/Draft delivery note/);
  expect(screen.getByText(/Do not dispatch/)).toBeVisible();
  expect(
    screen.queryByRole('button', {
      name: /Edit delivery|Export draft|Print draft|Check readiness|Prepare delivery/,
    }),
  ).toBeNull();
  await actor.click(button('Previous revision'));
  await screen.findByText(/Historical revision/);
  expect(screen.getByText(/Revision 1 ·/)).toBeVisible();
});
it('guides whole-pack entry, preserves input on validation failure and clears the editor on access loss', async () => {
  const actor = userEvent.setup();
  let calls = 0;
  start(
    (url) => {
      if (url.endsWith('/search')) return page();
      if (url.endsWith('/preview'))
        return ++calls === 1
          ? jsonResponse(409, {
              error: { code: 'CONFLICT', message: 'Line 1 exceeds the outstanding quantity.' },
            })
          : jsonResponse(403, {});
      return url.includes('/deliveries/') ? jsonResponse(200, { data: null }) : detail();
    },
    [...pickingPermissions, rights.deliveryRead, rights.deliveryCreate],
  );
  await actor.click(await screen.findByRole('button', { name: preview }, lazyRouteWait));
  await actor.click(await screen.findByRole('button', { name: 'Prepare delivery' }));
  const input = screen.getByLabelText('Plan line 1 (ROLL)');
  await actor.clear(input);
  await actor.type(input, '0.5');
  expect(input).toHaveAttribute('aria-invalid', 'true');
  await actor.clear(input);
  await actor.type(input, '2');
  expect(screen.getByText('Planned base quantity 20 M')).toBeVisible();
  expect(screen.getByLabelText(/Serial numbers for line 2/)).toBeVisible();
  await actor.click(button('Review quantities'));
  await screen.findByText('Line 1 exceeds the outstanding quantity.');
  expect(input).toHaveValue('2');
  await actor.click(button('Review quantities'));
  await screen.findByText(/Draft unavailable/);
  expect(screen.queryByLabelText('Plan line 1 (ROLL)')).toBeNull();
});
it('distinguishes loading, error, retry and an empty queue', async () => {
  let finish!: (r: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  let first = true;
  start(() => {
    if (first) {
      first = false;
      return pending;
    }
    return page([]);
  });
  await screen.findByText('Loading deliveries…', {}, lazyRouteWait);
  finish(jsonResponse(500, {}));
  await screen.findByText(/Could not load delivery/);
  await userEvent.click(button('Retry'));
  await screen.findByText(/No outstanding sales orders/);
});
