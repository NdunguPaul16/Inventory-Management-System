import mongoose, { type ClientSession } from 'mongoose';
import { Router, type ErrorRequestHandler } from 'express';
import {
  reportQuery,
  closeQuery,
  reportPageSize,
  reportExportLimit,
  reportOptions,
  tradingReport,
  type ReportQuery,
  type ReportRow,
} from '@ims/shared';
import { requireAuthenticated } from '../../middleware/require-permission.js';
import { AppError } from '../../lib/errors.js';
import { writeAuditLog } from '../audit/service.js';
import { digest } from '../customers/directory.js';
import { allow, type CommercialTrial } from '../sales/review-access.js';
import type { StockAssignment } from '../inventory/visibility.js';
import { access, type Access, type Context } from './access.js';
import { bounded, filterRows, totals } from './common.js';
import { inventory } from './inventory.js';
import { purchasing } from './purchasing.js';
import { outbound } from './outbound.js';
import { tradingDay } from './trading-close.js';

function source(q: ReportQuery, a: Access, s: ClientSession): Promise<ReportRow[]> {
  switch (q.kind) {
    case 'stock':
    case 'low':
    case 'catalogue':
    case 'movements':
    case 'valuation':
      return inventory(q, a, s);
    case 'purchases':
    case 'receipts':
      return purchasing(q, a, s);
    default:
      return outbound(q, a, s);
  }
}
async function report(ctx: Context, q: ReportQuery) {
  const actor = await access(ctx);
  const option = actor.options.find((o) => o.kind === q.kind);
  const warehouse = option?.sites.find((x) => x.id === q.site);
  allow(option && warehouse && (q.format === 'screen' || option[q.format]));
  return mongoose.connection.transaction(
    async (session) => {
      const generatedAt = new Date().toISOString();
      const rows = bounded(filterRows(await source(q, actor, session), q));
      // Bind later pages and copies to the exact authorized projection. Never silently
      // mix a refreshed ledger with results already shown on an earlier page.
      const snapshot = digest([
        actor.proof,
        q.kind,
        warehouse,
        q.item,
        q.party,
        q.search,
        q.from,
        q.to,
        q.status,
        q.outstanding,
        rows,
      ]);
      if (q.snapshot && snapshot !== q.snapshot)
        throw AppError.conflict('Report changed. Refresh from the first page.');
      if (q.scope === 'filtered' && rows.length > reportExportLimit)
        throw AppError.badRequest('Narrow the report to 500 rows or fewer, or copy this page.');
      const start = (q.page - 1) * reportPageSize;
      if (start && start >= rows.length) throw AppError.conflict('Refresh from the first page.');
      const data = q.scope === 'filtered' ? rows : rows.slice(start, start + reportPageSize);
      const result = tradingReport.parse({
        generatedAt,
        kind: q.kind,
        warehouse,
        scope: q.scope,
        snapshot,
        page: q.page,
        total: totals(rows),
        shown: totals(data),
        data,
      });
      if (q.format !== 'screen')
        await writeAuditLog({
          actorId: actor.id,
          entityType: 'trading_report',
          entityId: snapshot,
          action: 'trading_report.' + q.format,
          metadata: { kind: q.kind, scope: q.scope, rows: data.length },
          session,
        });
      allow((await access(ctx)).proof === actor.proof);
      return result;
    },
    { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
  );
}
export function reportRoutes(assign: StockAssignment, account: string, trial?: CommercialTrial) {
  const router = Router();
  router.use(requireAuthenticated);
  router.get('/options', async (_req, res) => {
    const a = await access({ assign, account, trial, auth: res.locals.auth! });
    res.json(reportOptions.parse({ data: a.options }));
  });
  router.post('/close', async (req, res) => {
    const input = closeQuery.safeParse(req.body);
    if (!input.success)
      throw AppError.badRequest('Check the selected trading day and report scope.');
    res.json(await tradingDay({ assign, account, trial, auth: res.locals.auth! }, input.data));
  });
  router.post('/run', async (req, res) => {
    const input = reportQuery.safeParse(req.body);
    if (!input.success) throw AppError.badRequest('Check the report dates, scope and page.');
    res.json(await report({ assign, account, trial, auth: res.locals.auth! }, input.data));
  });
  const safe: ErrorRequestHandler = (err, _req, res, _next) => {
    const error =
      err instanceof AppError && [400, 401, 403, 409].includes(err.status)
        ? err
        : AppError.conflict('Source evidence unavailable. Refresh or request reconciliation.');
    res.status(error.status).json({
      error: {
        code: error.code,
        message: error.status === 403 ? 'Report access unavailable.' : error.message,
      },
    });
  };
  router.use(safe);
  return router;
}
