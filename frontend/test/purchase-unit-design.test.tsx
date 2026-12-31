import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { it, expect, vi } from 'vitest';
import { PurchaseUnitDesign } from './design/PurchaseUnitDesign';

it('keeps the design preview local and uses only configured active choices', async () => {
  const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'));
  try {
    render(<PurchaseUnitDesign />);
    expect(screen.getByRole('radio', { name: /Pieces/ })).toBeChecked();
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    expect(screen.queryByText(/BAG/)).toBeNull();
    const search = screen.getByRole('searchbox');
    await userEvent.type(search, 'boxes');
    await userEvent.click(screen.getByRole('radio', { name: /Boxes/ }));
    const input = screen.getByLabelText('Quantity in BOX');
    fireEvent.change(input, { target: { value: '0.5' } });
    expect(screen.getByText('12 PCS')).toBeVisible();
    expect(screen.getByText(/splits a pack/)).toBeVisible();
    fireEvent.change(input, { target: { value: '0' } });
    expect(input).toHaveAccessibleDescription(/positive decimal/);
    fireEvent.change(input, { target: { value: '9'.repeat(34) } });
    expect(input).toHaveAccessibleDescription(/Nothing was rounded/);
    await userEvent.click(screen.getByRole('button', { name: 'Reset example' }));
    expect(screen.getByText('1 PCS')).toBeVisible();
    expect(network).not.toHaveBeenCalled();
  } finally {
    network.mockRestore();
  }
});
it('handles an empty search without changing the chosen purchase unit', async () => {
  render(<PurchaseUnitDesign />);
  await userEvent.click(screen.getByRole('radio', { name: /Cartons/ }));
  await userEvent.type(screen.getByRole('searchbox'), 'unavailable');
  expect(screen.getByText(/No matching unit/)).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Show all units' }));
  expect(screen.getByRole('radio', { name: /Cartons/ })).toBeChecked();
  expect(screen.getByText('144 PCS')).toBeVisible();
});
