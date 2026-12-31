import { screen, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import {
  settlementRead,
  shiftRights,
  shiftDesk,
  shiftWarning,
  shiftCommand,
  type ShiftCommand,
} from '@ims/shared';
import { strFromU8, unzipSync } from 'fflate';
import { ShiftCopy } from '../src/modules/finance/ShiftCopy';
import { shiftWorkbook } from '../src/modules/finance/shift-workbook';
import { canAccess } from '../src/modules/auth/permissions';
import {
  healthBody,
  jsonResponse,
  lazyRouteWait,
  renderRoute,
  sessionBody,
  testUser,
} from './utils';

const day = '2026-12-30',
  at = day + 'T06:00:00.000Z',
  number = 'SIM-SH-00000001';
const base = shiftDesk.parse({
  day,
  today: day,
  binding: 'd'.repeat(64),
  till: 'TILL-1',
  warehouse: 'North',
  duty: 'cashier',
  activeDay: null,
  canOpen: true,
  canRecover: true,
  print: false,
  excel: false,
  rows: [],
  totals: [],
  late: [],
  unassigned: 0,
});
const row = {
  number,
  opened: at,
  deadline: day + 'T18:00:00.000Z',
  cashier: 'Training',
  float: 1000,
  status: 'Open',
  overdue: false,
  canCount: true,
  canReview: false,
  counts: [],
  closed: null,
  reviewer: null,
  reason: null,
  methods: [],
  receipts: [],
};
const open = { ...base, activeDay: day, canOpen: false, rows: [row] };
const result = shiftDesk.parse({
  ...open,
  duty: 'reviewer',
  print: true,
  excel: true,
  activeDay: null,
  rows: [
    {
      ...row,
      canCount: false,
      counts: [{ cash: 1050, at, reason: null }],
      reviewer: 'Checker',
      closed: at,
      reason: '=CHECK()',
      status: 'Flagged',
      methods: [
        {
          method: 'Cash',
          count: 1,
          gross: 100,
          reversed: 0,
          expected: 1100,
          actual: 1050,
          difference: -50,
        },
      ],
    },
  ],
});
function mount(handle: (cmd: ShiftCommand) => Response) {
  const actor = {
    ...testUser([...new Set([...settlementRead, ...Object.values(shiftRights)])]),
    advancedExperience: true as const,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, o?: RequestInit) => {
      if (url.endsWith('/auth/refresh')) return jsonResponse(200, sessionBody(actor));
      if (url.endsWith('/auth/me')) return jsonResponse(200, { data: actor, meta: {} });
      if (url.endsWith('/health')) return jsonResponse(200, healthBody());
      if (url.endsWith('/shifts')) return handle(shiftCommand.parse(JSON.parse(String(o?.body))));
      throw Error('Unexpected request');
    }),
  );
  renderRoute('/finance/shifts', 60000);
  return userEvent.setup();
}
it('uses exact access and a blind count in either presentation, preserving cents and the request for recovery', async () => {
  expect(canAccess(testUser(['*']), shiftRights.read)).toBe(false);
  expect(canAccess(testUser([...settlementRead, 'shifts.*']), shiftRights.read)).toBe(false);
  const calls: ShiftCommand[] = [];
  const user = mount((cmd) => {
    calls.push(cmd);
    if (cmd.action === 'count') throw Error('Disconnected');
    if (cmd.action === 'recover')
      return jsonResponse(200, { action: 'count', at, number, requestId: cmd.requestId });
    return jsonResponse(200, open);
  });
  const cash = await screen.findByLabelText('Cash counted (KES)', {}, lazyRouteWait);
  expect(screen.getByRole('link', { name: 'Cashier shifts' })).toBeVisible();
  await user.type(cash, '10.255');
  await user.click(screen.getByRole('button', { name: 'Submit count' }));
  expect(screen.getByText(/positive KES/)).toBeVisible();
  await user.clear(cash);
  await user.type(cash, '10.25');
  await user.click(screen.getByRole('radio', { name: 'Advanced' }));
  expect(cash).toHaveValue('10.25');
  expect(screen.queryByText(/Expected KES/)).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Submit count' }));
  expect(await screen.findByText(/Outcome unknown/)).toBeVisible();
  const cmd = calls.find((c) => c.action === 'count');
  expect(cmd).toMatchObject({ number, cash: 1025 });
  await user.click(screen.getByRole('button', { name: 'Check outcome' }));
  expect(await screen.findByText(/Count submitted/)).toBeVisible();
  expect(calls.find((c) => c.action === 'recover')).toMatchObject({ requestId: cmd?.requestId });
  expect(calls.filter((c) => c.action === 'count')).toHaveLength(1);
});
it('shows unresolved discrepancies in Simple and offers only reauthorized copies', async () => {
  const user = mount(() => jsonResponse(200, result));
  expect(await screen.findByText(/Unresolved difference/, {}, lazyRouteWait)).toBeVisible();
  expect(screen.getByText(/Short KES 0.50/)).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Print statement' }));
  expect(await screen.findByText(/Inventory inc · Shift close/)).toBeVisible();
});
it('opens a shift only with verified evidence and submits independent review with the original day', async () => {
  const calls: ShiftCommand[] = [];
  const submitted = {
    ...open,
    duty: 'reviewer',
    rows: [
      {
        ...row,
        status: 'Submitted',
        canCount: false,
        canReview: true,
        counts: [{ cash: 1050, at, reason: null }],
      },
    ],
  };
  let stage = 0;
  const user = mount((cmd) => {
    if (cmd.action === 'desk') return jsonResponse(200, [base, submitted, result][stage]);
    calls.push(cmd);
    stage++;
    return jsonResponse(201, {
      action: cmd.action,
      requestId: 'requestId' in cmd ? cmd.requestId : null,
      number,
      at,
    });
  });
  await user.type(await screen.findByLabelText('Opening float (KES)', {}, lazyRouteWait), '10.00');
  await user.type(screen.getByLabelText('Float verification code'), 'float-01');
  await user.click(screen.getByRole('button', { name: 'Open shift' }));
  expect(calls[0]).toMatchObject({ action: 'open', float: 1000, evidence: 'FLOAT-01', day });
  await user.type(await screen.findByLabelText('Independent recount (KES)'), '10.50');
  await user.type(screen.getByLabelText('Payment verification code'), 'match-01');
  await user.type(screen.getByLabelText('Reason for any discrepancy'), 'Cash short');
  await user.click(screen.getByRole('button', { name: 'Review and close' }));
  expect(calls[1]).toMatchObject({
    action: 'review',
    evidence: 'MATCH-01',
    cash: 1050,
    day,
    number,
    reason: 'Cash short',
  });
  expect(await screen.findByText(/Review recorded/)).toBeVisible();
});
it('preserves signed differences on paper and exports editable formulas with locked original cents', () => {
  render(<ShiftCopy data={result} />);
  expect(screen.getByText(shiftWarning)).toBeVisible();
  expect(screen.getByText(/Difference KES -0.50/)).toBeVisible();
  const xml = strFromU8(unzipSync(shiftWorkbook(result))['xl/worksheets/sheet1.xml']!);
  expect(xml).toContain('<sheetProtection');
  expect(xml).toContain('r="F9" s="7"><f>ROUND(E9-D9,2)');
  expect(xml).toContain('r="G9" s="3"><v>1100');
  expect(xml).toContain('r="J9" s="3"><f>H9-G9');
  expect(xml).toContain('Matches');
  expect(xml).not.toContain('<f>=CHECK');
  expect(() => shiftWorkbook(shiftDesk.parse(open))).toThrow();
});
