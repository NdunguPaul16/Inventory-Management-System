import { salesWarehouseResult, salesAvailabilityInput, salesAvailabilityResult } from '@ims/shared';
import { stockSites } from '../inventory/visibility.js';
import { warehouseOptions, availability } from './warehouses.js';
import { Router, type ErrorRequestHandler, type RequestHandler, type Response } from 'express';
import {
  draftRights,
  draftCreate,
  draftEdit,
  draftCopy,
  saleParams,
  saleRevisionParams,
  saleLookup,
  saleQuery,
  z,
} from '@ims/shared';
import { requireAuthenticated, requirePermission } from '../../middleware/require-permission.js';
import { AppError } from '../../lib/errors.js';
import { requireDraftStorage } from './model.js';
import { readDraft, findDrafts, type DraftScope } from './directory.js';
import { saveDraft, copyDraft } from './service.js';
import { findSaleItems } from './catalogue.js';
import { assess } from '../pricing/review.js';

function exact(right: string): RequestHandler {
  return (_req, res, next) =>
    res.locals.auth?.permissions.includes(right) ? next() : next(AppError.forbidden());
}
const actor = (res: Response) => String(res.locals.auth!.userId);
// Team access would change this trusted scope, never a client-supplied creator.
const scope = (res: Response): DraftScope => ({ creator: actor(res) });
export const salesRoutes = Router();
salesRoutes.use(
  (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  },
  requireAuthenticated,
  exact(draftRights.read),
  requirePermission('customers.read'),
  requirePermission('inventory.items.read'),
);
const ready: RequestHandler = async (_req, _res, next) => {
  await requireDraftStorage();
  next();
};
salesRoutes.post('/search', ready, async (req, res) => {
  res.json(await findDrafts(scope(res), saleQuery.parse(req.body)));
});
salesRoutes.post('/items', ready, async (req, res) => {
  res.json(await findSaleItems(saleLookup.parse(req.body)));
});
salesRoutes.get('/:id/warehouses', exact('inventory.balances.read'), ready, async (req, res) => {
  const { id } = saleParams.parse(req.params);
  const sites = stockSites(res.locals.auth?.stockSites);
  await readDraft(scope(res), id);
  res.json(salesWarehouseResult.parse({ data: await warehouseOptions(sites) }));
});
salesRoutes.post('/:id/availability', exact('inventory.balances.read'), ready, async (req, res) => {
  const { id } = saleParams.parse(req.params);
  const input = salesAvailabilityInput.parse(req.body);
  const data = await availability(scope(res), id, stockSites(res.locals.auth?.stockSites), input);
  res.json(salesAvailabilityResult.parse({ data }));
});
salesRoutes.get('/:id', ready, async (req, res) => {
  res.json({ data: await readDraft(scope(res), saleParams.parse(req.params).id), meta: {} });
});
salesRoutes.get('/:id/versions/:version', ready, async (req, res) => {
  const { id, version } = saleRevisionParams.parse(req.params);
  res.json({ data: await readDraft(scope(res), id, version), meta: {} });
});
salesRoutes.post(
  '/',
  exact(draftRights.create),
  exact(draftRights.price),
  ready,
  async (req, res) => {
    const result = await saveDraft(
      scope(res),
      actor(res),
      draftCreate.parse(req.body),
      res.locals.auth!.permissions,
    );
    res.status(result.created ? 201 : 200).json({ data: result.data, meta: {} });
  },
);
salesRoutes.patch(
  '/:id',
  exact(draftRights.edit),
  exact(draftRights.price),
  ready,
  async (req, res) => {
    const result = await saveDraft(
      scope(res),
      actor(res),
      draftEdit.parse(req.body),
      res.locals.auth!.permissions,
      saleParams.parse(req.params).id,
    );
    res.json({ data: result.data, meta: {} });
  },
);
salesRoutes.post('/:id/copy', exact(draftRights.copy), ready, async (req, res) => {
  const { version, format } = draftCopy.parse(req.body);
  const data = await copyDraft(
    scope(res),
    actor(res),
    saleParams.parse(req.params).id,
    version,
    format,
  );
  res.json({ data, meta: {} });
});
salesRoutes.get('/:id/readiness', ready, async (req, res) => {
  const data = await assess(
    scope(res),
    saleParams.parse(req.params).id,
    res.locals.auth!.permissions,
  );
  res.json({ data, meta: {} });
});
const safe: ErrorRequestHandler = (error, _req, _res, next) => {
  if (error instanceof AppError) return next(error);
  if (error instanceof z.ZodError)
    return next(new AppError(400, 'VALIDATION_ERROR', 'Check the draft fields.'));
  return next(new AppError(500, 'INTERNAL_ERROR', 'Draft request failed.'));
};
salesRoutes.use(safe);
