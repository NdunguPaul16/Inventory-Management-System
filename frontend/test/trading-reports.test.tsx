import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { reportQuery, tradingReport, type ReportQuery, type TradingReport } from '@ims/shared';
import { reportWorkbook } from '../src/modules/reports/report-workbook';
import {
  healthBody,
  jsonResponse,
  lazyRouteWait,
  renderRoute,
  sessionBody,
  testUser,
} from './utils';

const site = 'a'.repeat(24),
  warehouse = { id: site, name: 'North depot', code: 'N' };
const stock = reportQuery.parse({ kind: 'stock', site });
const amounts = { onHand: '2.625', reserved: '1.125', available: '1.5' };
const total = { count: 1, units: [{ unit: 'KG', amounts }] };
const row = {
  ref: 'A001',
  sku: 'A001',
  name: 'Beans',
  unit: 'KG',
  status: 'Above level',
  amounts,
  tracking: 'Batch K',
};
const data = tradingReport.parse({
  scope: 'page',
  page: 1,
  kind: 'stock',
  warehouse,
  generatedAt: '2026-12-27T21:00:00.000Z',
  snapshot: 'b'.repeat(64),
  data: [row],
  total,
  shown: total,
});
function start(
  respond: (q: ReportQuery) => Response | Promise<Response>,
  permissions = ['reports.read', 'inventory.balances.read', 'inventory.items.read'],
  environment = 'test',
  eligible = false,
) {
  const user = { ...testUser(permissions), ...(eligible && { advancedExperience: true as const }) };
  const mock = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === '/api/v1/auth/refresh') return jsonResponse(200, sessionBody(user));
    if (url === '/api/v1/auth/me') return jsonResponse(200, { data: user, meta: {} });
    if (url === '/api/v1/health') {
      const health = healthBody();
      health.data.app.environment = environment;
      return jsonResponse(200, health);
    }
    if (url.endsWith('/reports/options') && environment !== 'test')
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'Unavailable' } });
    if (url.endsWith('/reports/options'))
      return jsonResponse(200, {
        data: ['stock', 'low'].map((kind) => ({
          kind,
          sites: [warehouse],
          excel: true,
          print: true,
        })),
      });
    const q = reportQuery.parse(JSON.parse(String(options?.body)));
    if (q.kind === 'low') return jsonResponse(200, { ...data, kind: 'low' });
    return respond(q);
  });
  vi.stubGlobal('fetch', mock);
  renderRoute('/reports/trading', 60000);
  return userEvent.setup();
}
const xml = (r: TradingReport, q = stock) =>
  strFromU8(unzipSync(reportWorkbook(r, q))['xl/worksheets/sheet1.xml']!);
it('protects report navigation from wildcard users', async () => {
  start(() => jsonResponse(200, data), ['*']);
  await screen.findByRole('heading', { name: 'Access denied' }, lazyRouteWait);
  expect(screen.queryByRole('link', { name: 'Trading reports' })).toBeNull();
  expect(screen.queryByRole('radio', { name: 'Advanced' })).toBeNull();
});
it('preserves report evidence, paging, warehouse and unsent filters without financial disclosure or new reads', async () => {
  const user = start(
    (q) => jsonResponse(200, { ...data, page: q.page, total: { ...total, count: 21 } }),
    undefined,
    'test',
    true,
  );
  await user.selectOptions(
    await screen.findByLabelText('Choose report', {}, lazyRouteWait),
    'stock',
  );
  await user.click(await screen.findByRole('button', { name: 'Next' }));
  await screen.findByText(/Page 2 · 1 of 21/);
  const reads = vi.mocked(fetch).mock.calls.length;
  const field = screen.getByLabelText('SKU or item');
  expect(field).not.toBeVisible();
  await user.click(screen.getByRole('radio', { name: 'Advanced' }));
  expect(screen.getByText('Tracking · Batch K')).toBeVisible();
  expect(field).toBeVisible();
  await user.type(field, 'A0');
  await user.click(screen.getByRole('radio', { name: 'Simple' }));
  expect(screen.getByText('Tracking · Batch K')).not.toBeVisible();
  expect(field).toBeVisible();
  expect(field).toHaveValue('A0');
  await user.clear(field);
  expect(field).toHaveFocus();
  expect(field).toBeVisible();
  expect(screen.getByLabelText('Warehouse')).toHaveValue(site);
  expect(screen.getByText(/Page 2 · 1 of 21/)).toBeVisible();
  expect(screen.getAllByText('1.5 KG')).toHaveLength(3);
  expect(screen.getByRole('article')).not.toHaveTextContent(/KES|margin|cost/i);
  expect(fetch).toHaveBeenCalledTimes(reads);
});
it('keeps the trial entry out of the operational sidebar', async () => {
  start(() => jsonResponse(404, {}), undefined, 'production');
  expect(await screen.findByRole('alert', {}, lazyRouteWait)).toHaveTextContent(
    /only in the isolated reporting trial/,
  );
  expect(screen.queryByRole('link', { name: 'Trading reports' })).toBeNull();
});
it('opens real management tasks, exposes tracking by keyboard and rechecks a page before print', async () => {
  const calls: ReportQuery[] = [];
  const user = start((q) => {
    calls.push(q);
    return jsonResponse(200, data);
  });
  const print = vi.spyOn(window, 'print').mockImplementation(() => {
    const page = document.querySelector('#draft-sale-print article')!;
    expect(page.textContent).toContain('Batch K');
    expect(page.textContent).not.toMatch(/KES|margin|cost/i);
  });
  try {
    const task = await screen.findByRole(
      'button',
      { name: /Check shortages.*1 line/ },
      lazyRouteWait,
    );
    await user.click(task);
    expect(screen.getByRole('link', { name: 'Trading reports' })).toBeVisible();
    await screen.findByText('Beans · A001');
    await user.selectOptions(screen.getByLabelText('Choose report'), 'stock');
    const details = await screen.findByText(/Details and tracking/);
    details.focus();
    expect(details).toHaveFocus();
    await user.click(details);
    expect(screen.getByText('Tracking · Batch K')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Print page' }));
    await waitFor(() => expect(print).toHaveBeenCalledOnce());
    expect(calls.at(-1)).toMatchObject({ snapshot: data.snapshot, scope: 'page', format: 'print' });
  } finally {
    print.mockRestore();
  }
});
it('discards stale responses after a new search and clears data on access withdrawal', async () => {
  let resolve!: (r: Response) => void;
  const late = new Promise<Response>((done) => {
    resolve = done;
  });
  const user = start((q) =>
    q.search === 'old'
      ? late
      : q.search === 'empty'
        ? jsonResponse(200, {
            ...data,
            data: [],
            total: { count: 0, units: [] },
            shown: { count: 0, units: [] },
          })
        : q.format === 'excel'
          ? jsonResponse(403, { error: { code: 'FORBIDDEN', message: 'Denied' } })
          : jsonResponse(200, data),
  );
  await user.selectOptions(
    await screen.findByLabelText('Choose report', {}, lazyRouteWait),
    'stock',
  );
  await screen.findByText('Beans · A001');
  const field = screen.getByLabelText('Search records');
  const run = screen.getByRole('button', { name: 'Run report' });
  await user.type(field, 'old');
  await user.click(run);
  expect(screen.getByText('Loading report…')).toBeVisible();
  await user.clear(field);
  await user.type(field, 'empty');
  await user.click(run);
  await screen.findByText(/No matching records here/);
  resolve(jsonResponse(200, data));
  await user.click(screen.getByRole('button', { name: 'Clear filters' }));
  await user.click(await screen.findByRole('button', { name: 'Excel · full filtered report' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/access unavailable/i);
  expect(screen.queryByText('Beans · A001')).toBeNull();
});
it('keeps authorized totals separate across pages and binds navigation to the displayed snapshot', async () => {
  const seen: ReportQuery[] = [];
  const user = start((q) => {
    seen.push(q);
    return jsonResponse(200, { ...data, page: q.page, total: { ...total, count: 21 } });
  });
  await user.selectOptions(
    await screen.findByLabelText('Choose report', {}, lazyRouteWait),
    'stock',
  );
  expect(await screen.findByText('All matching rows · 21 rows')).toBeVisible();
  expect(screen.getByText('This page only · 1 row')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByText(/Page 2 · 1 of 21/);
  expect(seen.at(-1)).toMatchObject({ page: 2, snapshot: data.snapshot });
});
it('writes scoped XLSX with untrusted text as inline cells, literal units and editable quantity formulas', () => {
  const result = xml({ ...data, data: [{ ...row, name: '=1+1', tracking: '@A1 +foo <f>A1</f>' }] });
  for (const v of [
    '=1+1',
    'inlineStr',
    '&lt;f&gt;A1',
    '28 Dec 2026',
    'North depot',
    'Page 1',
    '<f>J7-K7</f>',
    '<v>1.5</v>',
    'SUMPRODUCT(--($C$7:$C$7=C9),L7:L7)',
  ])
    expect(result).toContain(v);
  expect(result).not.toMatch(/KES|<f>1\+1|<f>A1|profit|FIFO/);
  expect(() =>
    xml({ ...data, data: [{ ...row, amounts: { available: '1.234567890123456' } }] }),
  ).toThrow(/precision/);
});
it('separates original signed cents, KES formulas and provisional margin in a full filtered workbook', () => {
  const money = { net: 300, cost: 350, profit: -50 };
  const profit = { count: 1, units: [], money };
  const result = xml(
    {
      ...data,
      scope: 'filtered',
      kind: 'margin',
      total: profit,
      shown: profit,
      data: [{ ...row, amounts: {}, margin: '-16.67%', money }],
    },
    reportQuery.parse({ kind: 'margin', site, from: '2026-12-01', to: '2026-12-28' }),
  );
  for (const value of [
    'Full filtered report',
    '2026-12-01 to 2026-12-28',
    '<v>-50</v>',
    '<f>J7/100</f>',
    '100*(J7-K7)/J7',
    '<f>SUM(L7:L7)/100</f>',
    '-16.67%',
  ])
    expect(result).toContain(value);
});
