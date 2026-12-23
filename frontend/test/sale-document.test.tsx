import { it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { unzipSync, strFromU8 } from 'fflate';
import { DraftDocument } from '../src/modules/sales/DraftDocument';
import { draftWorkbook } from '../src/modules/sales/workbook';
import { example } from './sales-fixture';

it('distinguishes the draft from issued documents and preserves unit evidence', () => {
  render(<DraftDocument draft={example} print />);
  expect(screen.getByText(/Draft sale/)).toBeVisible();
  expect(screen.getByText(/Tax is unassessed/)).toHaveTextContent('No stock reserved or issued');
  expect(screen.getByText('1 BOX = 10 PCS')).toBeVisible();
  expect(screen.getByText(/2 BOX × KES 1.25 per BOX/)).toBeVisible();
  expect(screen.getAllByText('KES 2.50')).toHaveLength(2);
});
it('separates editable formulas from recorded figures and treats spreadsheet-like names as text', () => {
  const sale = { ...example, lines: [{ ...example.lines[0]!, name: '=1+2 & <sample>' }] };
  const before = structuredClone(sale);
  const bytes = draftWorkbook(sale);
  const xml = strFromU8(unzipSync(bytes)['xl/worksheets/sheet1.xml']!);
  expect(xml).toContain('DRAFT SALE');
  expect(xml).toContain('=1+2 &amp; &lt;sample&gt;');
  expect(xml.match(/<f>[^<]*<\/f>/g)).toEqual([
    '<f>D7*E7</f>',
    '<f>D7*H7</f>',
    '<f>SUM(I7:I7)</f>',
  ]);
  expect(xml).toContain('r="M7" s="3"><v>2.50</v>');
  expect(xml).toContain('r="M8" s="3"><v>2.50</v>');
  expect(xml).not.toContain(example.customer.id);
  bytes.fill(0);
  expect(sale).toEqual(before);
});
it('stops an export when Excel would truncate an exact value', () => {
  expect(() =>
    draftWorkbook({ ...example, lines: [{ ...example.lines[0]!, quantity: '1234567890123456' }] }),
  ).toThrow(/precision/);
});
