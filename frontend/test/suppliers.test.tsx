import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { healthBody, jsonResponse, renderRoute, sessionBody, testUser } from './utils';
import { findDuplicates } from '../src/modules/suppliers/api/suppliers';

const supplier = {
  id: 'aaaaaaaaaaaaaaaaaaaaaaaa',
  supplierNo: 'SUP-AAAAAAAAAAAAAAAAAAAAAAAA',
  name: 'Nairobi Timber',
  legalName: null,
  contactName: null,
  email: 'buying@example.test',
  phone: null,
  address: null,
  kraPin: null,
  supportedCurrencies: ['KES'],
  paymentTermsDays: 0,
  notes: null,
  isActive: true,
  createdAt: '2026-12-10T08:00:00.000Z',
  updatedAt: '2026-12-10T08:00:00.000Z',
};

function mockSupplierPage(permissions: string[], failList = false, paged = false) {
  const user = testUser(permissions);
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/auth/refresh') return jsonResponse(200, sessionBody(user));
    if (url === '/api/v1/auth/me') return jsonResponse(200, { data: user, meta: {} });
    if (url === '/api/v1/health') return jsonResponse(200, healthBody());
    if (url.startsWith('/api/v1/suppliers/duplicates')) return jsonResponse(200, { data: [] });
    if (url === '/api/v1/suppliers' && init?.method === 'POST')
      return jsonResponse(201, {
        data: {
          ...supplier,
          id: 'bbbbbbbbbbbbbbbbbbbbbbbb',
          name: 'New Supplier',
          supplierNo: 'SUP-BBBBBBBBBBBBBBBBBBBBBBBB',
        },
        meta: {},
      });
    if (paged && url.startsWith('/api/v1/suppliers?')) {
      const params = new URL(url, 'http://localhost').searchParams;
      const page = Number(params.get('cursor') ?? 1);
      return jsonResponse(200, {
        data: params.get('q') ? [] : [{ ...supplier, name: 'Vendor ' + page }],
        meta: { hasMore: page < 3, nextCursor: page < 3 ? String(page + 1) : null },
      });
    }
    if (url.startsWith('/api/v1/suppliers?'))
      return failList
        ? jsonResponse(503, { error: { message: 'Unavailable' } })
        : jsonResponse(200, { data: [supplier], meta: { hasMore: false, nextCursor: null } });
    throw new Error(`Unexpected test request: ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('supplier management page', () => {
  it('goes back one page and recovers from an empty search without granting write access', async () => {
    mockSupplierPage(['suppliers.read'], false, true);
    renderRoute('/purchasing/suppliers');
    await screen.findByText('Vendor 1');
    for (const number of [2, 3]) {
      await userEvent.click(screen.getByRole('button', { name: 'Next' }));
      await screen.findByText('Vendor ' + number);
    }
    await userEvent.click(screen.getByRole('button', { name: 'Previous' }));
    await screen.findByText('Vendor 2');
    await userEvent.type(screen.getByLabelText('Search suppliers'), 'absent{Enter}');
    await screen.findByText('No suppliers found.');
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters and show all' }));
    await screen.findByText('Vendor 1');
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Create supplier' })).not.toBeInTheDocument();
  });
  it('shows supplier records and hides write controls from a read-only user', async () => {
    mockSupplierPage(['suppliers.read']);
    renderRoute('/purchasing/suppliers');
    expect(await screen.findByText('Nairobi Timber')).toBeInTheDocument();
    expect(screen.getByText('SUP-AAAAAAAAAAAAAAAAAAAAAAAA')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create supplier' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Deactivate' })).not.toBeInTheDocument();
  });

  it('reports a retryable list error without displaying a blank table', async () => {
    const fetchMock = mockSupplierPage(['suppliers.read'], true);
    renderRoute('/purchasing/suppliers');
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load suppliers.');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/suppliers?q=&status=active&limit=25',
      expect.anything(),
    );
  });

  it('requires a supplier name and submits the simple create form', async () => {
    const fetchMock = mockSupplierPage(['suppliers.read', 'suppliers.create']);
    renderRoute('/purchasing/suppliers');
    await screen.findByText('Nairobi Timber');
    await userEvent.click(screen.getByRole('button', { name: 'Create supplier' }));
    const name = screen.getByRole('textbox', { name: /^name$/i });
    expect(name).toBeRequired();
    await userEvent.click(screen.getByRole('button', { name: 'Save supplier' }));
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) => url === '/api/v1/suppliers' && init?.method === 'POST',
      ),
    ).toBe(false);
    await userEvent.type(name, 'New Supplier');
    await userEvent.click(screen.getByRole('button', { name: 'Save supplier' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Supplier saved.');
    const createCall = fetchMock.mock.calls.find(
      ([url, init]) => url === '/api/v1/suppliers' && init?.method === 'POST',
    );
    expect(JSON.parse(String(createCall?.[1]?.body))).toMatchObject({
      name: 'New Supplier',
      supportedCurrencies: ['KES', 'USD'],
      paymentTermsDays: 0,
    });
  });

  it('sends only duplicate-check fields, not unrelated supplier form values', async () => {
    const request = vi.fn(async (_url: string) => ({ data: [] }));
    await findDuplicates(request as never, {
      name: 'Timber',
      email: 'buying@example.test',
      phone: '',
      kraPin: '',
      legalName: 'Full Business Name',
      supportedCurrencies: 'KES, USD',
      paymentTermsDays: '30',
    });
    const url = request.mock.calls[0]?.[0] as string;
    expect(url).toContain('/suppliers/duplicates?');
    expect(url).toContain('name=Timber');
    expect(url).toContain('email=buying%40example.test');
    expect(url).not.toContain('legalName');
    expect(url).not.toContain('supportedCurrencies');
  });
});
