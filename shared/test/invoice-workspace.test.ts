import { expect, it } from 'vitest';
import { workspaceQuery, workspaceAccess, workspaceCopy, permissionSchema } from '../src/index.js';
it('requires a prior result for paging or copying and rejects injected authority or figures', () => {
  expect(workspaceQuery.parse({ customer: '  Workshop  ' })).toMatchObject({
    page: 1,
    format: 'screen',
    customer: 'Workshop',
  });
  for (const bad of [
    { page: 2 },
    { format: 'excel' },
    { limit: 101 },
    { task: 'approved' },
    { customerIds: [] },
    { grossCents: 40 },
    { format: 'excel', page: 2, snapshot: 'a'.repeat(64) },
  ])
    expect(workspaceQuery.safeParse(bad).success).toBe(false);
  expect(workspaceQuery.parse({ format: 'excel', snapshot: 'b'.repeat(64) }).format).toBe('excel');
});
it('keeps discovery, financial review and workbook grants exact and independent', () => {
  for (const permission of [...workspaceAccess, ...workspaceCopy])
    expect(permissionSchema.parse(permission)).not.toContain('*');
  expect(workspaceAccess).toContain('customers.read');
  expect(workspaceAccess).toContain('sales.orders.reconciliation.read');
  expect(workspaceCopy).toContain('sales.orders.reconciliation.export');
  expect(workspaceCopy.some((p) => (workspaceAccess as readonly string[]).includes(p))).toBe(false);
});
