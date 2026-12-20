import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { PurchasingWalkthrough } from './design/PurchasingWalkthrough';
import { portions, quotedLine } from '../../shared/test/purchase-cost.fixture';

it('explains count versus posting without business actions, storage or API calls', async () => {
  const user = userEvent.setup();
  const network = vi.fn().mockRejectedValue(new Error('Unexpected network call'));
  vi.stubGlobal('fetch', network);
  const write = vi.spyOn(Storage.prototype, 'setItem');
  try {
    render(<PurchasingWalkthrough />);
    expect(screen.getByText(/Fictional example/)).toBeVisible();
    const steps = screen.getAllByRole('button');
    expect(steps).toHaveLength(5);
    const sample = within(screen.getByRole('region', { name: 'Selected example' }));
    for (const [index, label] of [
      'Buyer',
      'Independent approver',
      'Warehouse receiver',
      'Independent stock poster',
      'Accounts reviewer',
    ].entries()) {
      await user.tab();
      expect(steps[index]).toHaveFocus();
      await user.keyboard('{Enter}');
      expect(steps[index]).toHaveAttribute('aria-current', 'step');
      expect(sample.getByText(label)).toBeVisible();
      expect(sample.getByText('When to stop')).toBeVisible();
      const counts = sample.getAllByRole('definition').map((x) => x.textContent);
      expect(counts).toEqual([
        '72 PCS',
        [0, 0, 24, 24, 72][index] + ' PCS',
        [0, 0, 0, 24, 72][index] + ' PCS',
      ]);
    }
    await user.click(steps[1]!);
    expect(sample.getByText(/helped prepare this revision/)).toBeVisible();
    expect(network).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  } finally {
    write.mockRestore();
  }
});

it('matches the fictional landed cost, invoice and delivery split to the proposed cent calculations', async () => {
  render(<PurchasingWalkthrough />);
  const cost = quotedLine(
    '500',
    '3',
    { basisPoints: 500n },
    { freight: 1500n, includedTax: 0n, recoverableTax: 12000n },
  );
  const first = portions(cost.landed, '72', ['24']);
  const amount = (cents: bigint) =>
    (cents / 100n).toLocaleString('en-KE') + '.' + (cents % 100n).toString().padStart(2, '0');
  expect(screen.getByText('Stock cost').nextElementSibling).toHaveTextContent(amount(cost.landed));
  expect(screen.getByText('Supplier invoice').nextElementSibling).toHaveTextContent(
    amount(cost.payable),
  );
  await userEvent.click(screen.getByRole('button', { name: /Stock/ }));
  const example = screen.getByRole('region', { name: 'Selected example' });
  expect(example).toHaveTextContent('KES ' + amount(first.amounts[0]!));
  expect(example).toHaveTextContent('KES ' + amount(first.outstanding));
});
