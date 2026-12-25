import { Router, type RequestHandler, type ErrorRequestHandler } from 'express';
import {
  pricingRights,
  priceLookup,
  priceQuery,
  priceCommand,
  saleLookup,
  saleParams,
  z,
} from '@ims/shared';
import { requireAuthenticated, requirePermission } from '../../middleware/require-permission.js';
import { AppError } from '../../lib/errors.js';
import { findSaleItems } from '../sales/catalogue.js';
import { nameKey } from '../customers/directory.js';
import { currentBook, pricingCollection, publicPrice, requirePricing } from './model.js';
import { suggest, writePrice } from './catalogue.js';

export const pricingRoutes = Router();
function exact(grant: string): RequestHandler {
  return (_req, res, next) =>
    res.locals.auth?.permissions.includes(grant) ? next() : next(AppError.forbidden());
}
const ready: RequestHandler = async (_req, _res, next) => {
  await requirePricing();
  next();
};
pricingRoutes.use(
  (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  },
  requireAuthenticated,
  requirePermission('customers.read'),
  requirePermission('inventory.items.read'),
);
pricingRoutes.post('/resolve', exact(pricingRights.resolve), ready, async (req, res) => {
  res.json({ data: await suggest(priceLookup.parse(req.body)), meta: {} });
});
pricingRoutes.use(exact(pricingRights.read));
pricingRoutes.post('/items', ready, async (req, res) => {
  res.json(await findSaleItems(saleLookup.parse(req.body)));
});
pricingRoutes.post('/search', ready, async (req, res) => {
  const { q, kind, active, page } = priceQuery.parse(req.body);
  const rows = (await currentBook()).entries.filter(
    (row) =>
      (!kind || row.definition.kind === kind) &&
      (active === undefined || row.definition.active === active) &&
      nameKey(row.label + ' ' + row.target).includes(nameKey(q)),
  );
  res.json({
    data: rows.slice((page - 1) * 15, page * 15),
    meta: { more: rows.length > page * 15 },
  });
});
pricingRoutes.post('/:id/history', exact(pricingRights.history), ready, async (req, res) => {
  const { id } = saleParams.parse(req.params);
  const { page } = priceQuery.pick({ page: true }).parse(req.body);
  const rows = await pricingCollection()
    .find({ id })
    .sort({ version: -1 })
    .skip((page - 1) * 15)
    .limit(16)
    .toArray();
  res.json({ data: rows.slice(0, 15).map(publicPrice), meta: { more: rows.length > 15 } });
});
pricingRoutes.post('/', exact(pricingRights.manage), ready, async (req, res) => {
  const input = priceCommand.parse(req.body);
  res.json({ data: await writePrice(input, String(res.locals.auth!.userId)), meta: {} });
});
const safe: ErrorRequestHandler = (e, _req, _res, next) => {
  if (e instanceof AppError) return next(e);
  if (e instanceof z.ZodError)
    return next(new AppError(400, 'VALIDATION_ERROR', 'Check the pricing fields.'));
  return next(new AppError(500, 'INTERNAL_ERROR', 'Unable to complete the pricing request.'));
};
pricingRoutes.use(safe);
