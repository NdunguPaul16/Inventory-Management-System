import { z } from 'zod';
import { commercialRights as g, settlementRights as rights } from './permission-catalogue.js';
import { workspaceAccess, workspaceCopy } from './invoice-workspace.js';
import { customerSummary } from './customers.js';
import { salesWarehouse } from './sales-review.js';
import { trialNumber } from './invoice-document.js';

export const settlementRead = [
  ...workspaceAccess,
  g.issueHistory,
  g.creditHistory,
  rights.read,
] as const;
export const settlementPrint = [
  rights.print,
  g.reconciliationExport,
  g.print,
  g.documentPrint,
  g.trialPrint,
  g.creditPrint,
] as const;
export const settlementExcel = [
  rights.excel,
  ...workspaceCopy,
  g.trialExcel,
  g.creditExport,
] as const;
export const settlementWarning =
  'Fictional payments only. No money collected or transferred. Invalid for settlement.';
export const settlementOptions = z.strictObject({
  customers: z.array(
    customerSummary.pick({ id: true, customerNo: true, name: true, isActive: true }),
  ),
  sites: z.array(salesWarehouse),
  today: z.iso.date(),
});
export type SettlementOptions = z.infer<typeof settlementOptions>;

export const settlementScope = z.strictObject({
  customerId: customerSummary.shape.id,
  site: salesWarehouse.shape.id,
});
export type SettlementScope = z.infer<typeof settlementScope>;
export const acceptedSource = z.strictObject({
  number: z.union([trialNumber, z.string().regex(/^SIM-CN-\d{8}$/)]),
  order: z.string(),
  at: z.iso.datetime(),
  cents: z.number().int().nonnegative(),
  invoice: trialNumber.nullable(),
});
export type AcceptedSource = z.infer<typeof acceptedSource>;
export const settlementEvidence = z.strictObject({
  customer: settlementOptions.shape.customers.element,
  warehouse: salesWarehouse,
  documents: z.array(acceptedSource),
});
export type SettlementEvidence = z.infer<typeof settlementEvidence>;
