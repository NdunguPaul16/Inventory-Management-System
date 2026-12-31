import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { closeRead, closeQuery, tradingClose, type CloseQuery } from '@ims/shared';
import { dayBook } from '../src/modules/reports/day-workbook';
import {
  healthBody,
  jsonResponse,
  lazyRouteWait,
  renderRoute,
  sessionBody,
  testUser,
} from './utils';
const warehouse = { id: 'a'.repeat(24), code: 'N', name: 'North' };
const report = tradingClose.parse({
  warehouse,
  day: '2026-12-30',
  cutoff: '2026-12-30T20:30:00.001Z',
  snapshot: 'b'.repeat(64),
  page: 1,
  total: 1,
  activity: 1,
  print: false,
  excel: false,
  stock: null,
  stockWarning: null,
  invoiceCents: 0,
  creditCents: 29,
  netCents: -29,
  tasks: [{ key: 'returns', orders: 1, carried: 1 }],
  rows: [
    {
      order: 'SO-2026-00001',
      customer: '=1+2',
      activity: true,
      tasks: ['returns'],
      carried: ['returns'],
      warnings: ['Check original claim.'],
      events: [
        {
          at: '2026-12-30T19:30:00.000Z',
          ref: 'SIM-CN-00000001',
          action: 'Credit · Accepted',
          net: 25,
          tax: 4,
        },
      ],
      lines: [
        {
          sku: 'Beans',
          unit: 'KG',
          selling: 'KG',
          factor: '1',
          unitCents: 100,
          ordered: '1',
          issued: '1',
          handed: '1',
          outstanding: '0',
          billed: '1',
          unbilled: '0',
          restocked: '0.5',
          credited: '0.25',
          awaiting: '0.25',
        },
      ],
      invoiceCents: 0,
      creditCents: 29,
      netCents: -29,
    },
  ],
});
function open(respond: (q: CloseQuery) => Response, access = true) {
  const actor = {
    ...testUser(
      access ? [...closeRead] : ['reports.read', 'inventory.items.read', 'inventory.balances.read'],
    ),
    advancedExperience: true as const,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, options?: RequestInit) => {
      if (url.endsWith('/auth/refresh')) return jsonResponse(200, sessionBody(actor));
      if (url.endsWith('/auth/me')) return jsonResponse(200, { data: actor, meta: {} });
      if (url.endsWith('/health')) return jsonResponse(200, healthBody());
      if (url.endsWith('/reports/options'))
        return jsonResponse(200, {
          data: [{ kind: 'deliveries', sites: [warehouse], print: false, excel: false }],
        });
      if (url.endsWith('/reports/close'))
        return respond(closeQuery.parse(JSON.parse(String(options?.body))));
      throw Error('Unexpected request');
    }),
  );
  renderRoute('/reports/trading', 60000);
  return userEvent.setup();
}
it('keeps essential warnings and negative provisional net in Simple and opens audit details without another read', async () => {
  const query = vi.fn(() => jsonResponse(200, report));
  const user = open(query);
  await user.click(
    await screen.findByRole('button', { name: 'Review trading day' }, lazyRouteWait),
  );
  await user.click(screen.getByRole('button', { name: 'Review day' }));
  expect(await screen.findByText('KES -0.29')).toBeVisible();
  expect(screen.getByText('Return awaiting credit · carried')).toBeVisible();
  expect(screen.getByText('Check original claim.')).toBeVisible();
  expect(screen.queryByText('Download Excel')).toBeNull();
  expect(screen.queryByText('Print summary')).toBeNull();
  expect(screen.getByText(/SIM-CN-/)).not.toBeVisible();
  await user.click(screen.getByRole('radio', { name: 'Advanced' }));
  expect(screen.getByText(/SIM-CN-/)).toBeVisible();
  expect(query).toHaveBeenCalledTimes(1);
  await user.selectOptions(screen.getByLabelText('Task'), 'approval');
  expect(screen.queryByText(/SIM-CN-/)).toBeNull();
});
it('clears figures after a stale page and binds pagination to the selected cutoff', async () => {
  const pages: CloseQuery[] = [];
  const user = open((q) => {
    pages.push(q);
    if (pages.length <= 2) return jsonResponse(200, { ...report, page: q.page, total: 21 });
    return jsonResponse(409, { error: { code: 'CONFLICT', message: 'Private' } });
  });
  await user.selectOptions(
    await screen.findByLabelText('Choose report', {}, lazyRouteWait),
    'close',
  );
  await user.click(screen.getByRole('button', { name: 'Review day' }));
  await user.click(await screen.findByRole('button', { name: 'Next' }));
  await user.click(await screen.findByRole('button', { name: 'Previous' }));
  expect(await screen.findByText(/Figures withheld/)).toBeVisible();
  expect(pages.map((p) => p.page)).toEqual([1, 2, 1]);
  for (const page of pages.slice(1))
    expect(page).toMatchObject({ snapshot: report.snapshot, cutoff: report.cutoff });
  expect(screen.queryByText('KES -0.29')).toBeNull();
  expect(screen.queryByText('Private')).toBeNull();
});
it('requires explicit reconciliation access to offer the workspace', async () => {
  open(() => jsonResponse(200, report), false);
  await screen.findByLabelText('Choose report', {}, lazyRouteWait);
  expect(screen.queryByText('Trading day close')).toBeNull();
});
it('separates editable KES formulas and locked evidence, literal text, carry and comparison cells', () => {
  const xml = strFromU8(unzipSync(dayBook(report, ''))['xl/worksheets/sheet1.xml']!);
  for (const part of [
    'sheetProtection',
    'r="F9" s="8"><f>ROUND(D9-E9,2)',
    'r="J9" s="3"><v>-29',
    'r="I9" s="9"><f>IFERROR',
    'r="G15" s="6"><f>ROUND(D16-E16,0)',
    'r="H15" s="6"><f>ROUND(F16-G16,0)',
    'Matches',
    '(carried)',
    '0.25',
    'Check original claim.',
    'SIM-CN-00000001',
    '>=1+2</t>',
  ])
    expect(xml).toContain(part);
  expect(xml).not.toContain('<f>=1+2');
  expect(() => dayBook({ ...report, invoiceCents: 1e15 }, '')).toThrow(RangeError);
});
