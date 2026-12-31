import {
  stockResponse,
  stockSites,
  checkSite,
  siteFilter,
  visibleAction,
  visibleMovement,
} from './visibility.js';
import { StockAction } from './action-model.js';
import { StockCount } from './count-model.js';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import {
  adjustmentSchema,
  enterStockCountSchema,
  enterSerialStockCountSchema,
  freezeStockCountSchema,
  isSystemStockApprover,
  openingStockSchema,
  openingStockBatchSchema,
  openingStockImportSchema,
  rejectStockCountSchema,
  rejectStockActionSchema,
  reversalRequestSchema,
  stockActionQuerySchema,
  stockCountQuerySchema,
  stockCountOptionQuerySchema,
  stockReferenceQuerySchema,
  stockQuerySchema,
  stockLayerQuerySchema,
  stockValuationQuerySchema,
  transferSchema,
  z,
  type AdjustmentInput,
  type OpeningStockInput,
  type OpeningStockBatchInput,
  type OpeningStockImportInput,
  type TransferStockInput,
} from '@ims/shared';
import {
  getFifoLayers,
  getMovementHistory,
  listStockBalances,
  reconcileBalances,
  transfer,
} from './engine/service.js';
import { AppError } from '../../lib/errors.js';
import { requireAnyPermission, requirePermission } from '../../middleware/require-permission.js';
import { validate } from '../../middleware/validate.js';
import {
  approveStockAction,
  createStockAction,
  createOpeningImport,
  getStockAction,
  listStockActions,
  postStockAction,
  rejectStockAction,
} from './action-service.js';
import {
  approveStockCount,
  enterStockCount,
  enterSerialStockCount,
  freezeStockCount,
  getStockCount,
  listStockCounts,
  postStockCount,
  rejectStockCount,
} from './count-service.js';
import { listActiveStockItems, listCountableItems, listCountLocations } from './count-options.js';
import { getStockValuationAsAt } from './valuation-service.js';
import { categoryRoutes } from './categories/routes.js';
import { itemRoutes } from './items/routes.js';
import { locationRoutes } from './locations/routes.js';

const itemParams = z.object({ itemId: z.string().regex(/^[a-f\d]{24}$/i) });
const movementParams = z.object({ movementId: z.string().regex(/^[a-f\d]{24}$/i) });
const requestParams = z.object({ requestId: z.string().regex(/^[a-f\d]{24}$/i) });
const countParams = z.object({ countId: z.string().regex(/^[a-f\d]{24}$/i) });

function actorId(res: Response) {
  const id = res.locals.auth?.userId;
  if (!id) throw new AppError(401, 'UNAUTHENTICATED', 'Sign in is required');
  return String(id);
}

function idempotencyKey(req: Request) {
  const key = req.get('Idempotency-Key');
  if (!key) throw AppError.badRequest('Idempotency-Key header is required');
  return key;
}

function permissions(res: Response): readonly string[] {
  const granted = res.locals.auth?.permissions;
  if (!granted) throw AppError.unauthenticated();
  return granted;
}

export const inventoryRoutes = Router();

inventoryRoutes.use('/categories', categoryRoutes);
inventoryRoutes.use('/items', itemRoutes);
inventoryRoutes.use('/locations', locationRoutes);
// Resolve only after authentication. Master-data access stays under its own routes.
const guard = (res: Response) => res.locals.auth?.stockGuard;
const sites = (res: Response) => stockSites(res.locals.auth?.stockSites);
inventoryRoutes.use((_req, res, next) => {
  if (res.locals.auth) sites(res);
  next();
});

async function assertActionSite(res: Response, id: string) {
  const scope = sites(res);
  if (scope === 'all') return;
  const action = await StockAction.findById(id).select('payload').lean();
  if (!action || !(await visibleAction(scope, action.payload))) throw AppError.notFound();
}
async function assertCountSite(res: Response, id: string) {
  const scope = sites(res);
  if (scope !== 'all' && !(await StockCount.exists({ _id: id, ...siteFilter(scope) })))
    throw AppError.notFound();
}

const requireStockApproverRole: RequestHandler = (_req, res, next) => {
  if (!res.locals.authUser || !isSystemStockApprover(res.locals.authUser)) {
    return next(AppError.forbidden());
  }
  return next();
};

const canSelectStockReferences = requireAnyPermission(
  'inventory.opening.request',
  'inventory.adjustments.request',
  'inventory.transfers.post',
  'inventory.counts.freeze',
);

inventoryRoutes.get(
  '/options/items',
  canSelectStockReferences,
  validate({ query: stockReferenceQuerySchema }),
  async (_req, res) => {
    const query = res.locals.validated?.query as z.infer<typeof stockReferenceQuerySchema>;
    res.json({ data: await listActiveStockItems(query), meta: {} });
  },
);

inventoryRoutes.get(
  '/options/locations',
  canSelectStockReferences,
  validate({ query: stockReferenceQuerySchema }),
  async (_req, res) => {
    const query = res.locals.validated?.query as z.infer<typeof stockReferenceQuerySchema>;
    res.json({ data: await listCountLocations(query, sites(res)), meta: {} });
  },
);

const balancePage: RequestHandler = async (_req, res) => {
  const query = res.locals.validated?.query as z.infer<typeof stockQuerySchema>;
  const valuation = permissions(res).includes('inventory.valuation.read');
  const balances = await listStockBalances(query, sites(res));
  res.json({
    data: valuation ? balances : balances.map(({ value: _withheld, ...quantity }) => quantity),
    meta: {},
  });
};

inventoryRoutes.get(
  '/balances',
  requirePermission('inventory.balances.read'),
  validate({ query: stockQuerySchema }),
  balancePage,
);

// A new scoped read at download time prevents an old screen from authorizing a copy.
inventoryRoutes.get(
  '/balances/export',
  requirePermission('inventory.balances.read'),
  (_req, res, next) =>
    permissions(res).includes('inventory.balances.export') ? next() : next(AppError.forbidden()),
  validate({ query: stockQuerySchema }),
  balancePage,
);

inventoryRoutes.get(
  '/valuation',
  requirePermission('inventory.valuation.read'),
  validate({ query: stockValuationQuerySchema }),
  async (_req, res) => {
    const query = res.locals.validated?.query as z.infer<typeof stockValuationQuerySchema>;
    if (!permissions(res).includes('inventory.valuation.read')) throw AppError.forbidden();
    res.json({ data: await getStockValuationAsAt(query, sites(res)), meta: { asAt: query.asAt } });
  },
);

inventoryRoutes.get(
  '/items/:itemId/layers',
  requirePermission('inventory.layers.read'),
  validate({
    params: itemParams,
    query: stockLayerQuerySchema,
  }),
  async (_req, res) => {
    const params = res.locals.validated?.params as z.infer<typeof itemParams>;
    const query = res.locals.validated?.query as z.infer<typeof stockLayerQuerySchema>;
    checkSite(sites(res), query.locationId);
    res.json({
      data: stockResponse(
        permissions(res),
        await getFifoLayers(params.itemId, query.locationId, query),
      ),
      meta: {},
    });
  },
);

inventoryRoutes.get(
  '/items/:itemId/movements',
  requirePermission('inventory.movements.read'),
  validate({ params: itemParams, query: stockQuerySchema }),
  async (_req, res) => {
    const params = res.locals.validated?.params as z.infer<typeof itemParams>;
    const query = res.locals.validated?.query as z.infer<typeof stockQuerySchema>;
    const { itemId: _itemId, ...options } = query;
    res.json({
      data: stockResponse(
        permissions(res),
        await getMovementHistory(params.itemId, options, sites(res)),
      ),
      meta: {},
    });
  },
);

inventoryRoutes.post(
  '/opening-stock',
  requirePermission('inventory.opening.request'),
  validate({ body: openingStockSchema }),
  async (_req, res) => {
    const body = res.locals.validated?.body as OpeningStockInput;
    checkSite(sites(res), body.locationId);
    const result = await createStockAction(
      'OPENING',
      body,
      actorId(res),
      permissions(res),
      guard(res),
    );
    res.status(201).json({ data: stockResponse(permissions(res), result), meta: {} });
  },
);

inventoryRoutes.post(
  '/opening-stock/batches',
  requirePermission('inventory.opening.request'),
  validate({ body: openingStockBatchSchema }),
  async (_req, res) => {
    const body = res.locals.validated?.body as OpeningStockBatchInput;
    for (const line of body.lines) checkSite(sites(res), line.locationId);
    const result = await createStockAction(
      'OPENING_BATCH',
      body,
      actorId(res),
      permissions(res),
      guard(res),
    );
    res.status(201).json({ data: stockResponse(permissions(res), result), meta: {} });
  },
);

inventoryRoutes.post(
  '/opening-stock/imports',
  requirePermission('inventory.opening.request'),
  validate({ body: openingStockImportSchema }),
  async (_req, res) => {
    const body = res.locals.validated?.body as OpeningStockImportInput;
    const result = await createOpeningImport(
      body,
      actorId(res),
      permissions(res),
      sites(res),
      guard(res),
    );
    res.status(201).json({ data: stockResponse(permissions(res), result), meta: {} });
  },
);

inventoryRoutes.post(
  '/adjustments',
  requirePermission('inventory.adjustments.request'),
  validate({ body: adjustmentSchema }),
  async (_req, res) => {
    const body = res.locals.validated?.body as AdjustmentInput;
    checkSite(sites(res), body.locationId);
    const result = await createStockAction(
      'ADJUSTMENT',
      body,
      actorId(res),
      permissions(res),
      guard(res),
    );
    res.status(201).json({ data: stockResponse(permissions(res), result), meta: {} });
  },
);

inventoryRoutes.post(
  '/transfers',
  requirePermission('inventory.transfers.post'),
  validate({ body: transferSchema }),
  async (req, res) => {
    const body = res.locals.validated?.body as TransferStockInput;
    checkSite(sites(res), body.fromLocationId);
    checkSite(sites(res), body.toLocationId);
    const recheck = guard(res);
    const result = await transfer(
      {
        ...body,
        postedBy: actorId(res),
        idempotencyKey: idempotencyKey(req),
      },
      recheck && (async (_movements, session) => recheck(session)),
    );
    res.status(201).json({ data: stockResponse(permissions(res), result), meta: {} });
  },
);

inventoryRoutes.post(
  '/movements/:movementId/reverse',
  requirePermission('inventory.movements.reverse.request'),
  validate({ params: movementParams, body: reversalRequestSchema }),
  async (_req, res) => {
    const params = res.locals.validated?.params as z.infer<typeof movementParams>;
    const body = res.locals.validated?.body as z.infer<typeof reversalRequestSchema>;
    if (!(await visibleMovement(sites(res), params.movementId))) throw AppError.notFound();
    const result = await createStockAction(
      'REVERSAL',
      { movementId: params.movementId, reason: body.reason },
      actorId(res),
      permissions(res),
      guard(res),
    );
    res.status(201).json({ data: stockResponse(permissions(res), result), meta: {} });
  },
);

inventoryRoutes.get(
  '/requests',
  requirePermission('inventory.requests.read'),
  validate({ query: stockActionQuerySchema }),
  async (_req, res) => {
    const query = res.locals.validated?.query as z.infer<typeof stockActionQuerySchema>;
    res.json({
      data: stockResponse(permissions(res), await listStockActions(query, sites(res))),
      meta: {},
    });
  },
);

inventoryRoutes.get(
  '/requests/:requestId',
  requirePermission('inventory.requests.read'),
  validate({ params: requestParams }),
  async (_req, res) => {
    const params = res.locals.validated?.params as z.infer<typeof requestParams>;
    await assertActionSite(res, params.requestId);
    res.json({
      data: stockResponse(permissions(res), await getStockAction(params.requestId)),
      meta: {},
    });
  },
);

inventoryRoutes.post(
  '/requests/:requestId/approve',
  requireAnyPermission(
    'inventory.opening.approve',
    'inventory.adjustments.approve',
    'inventory.movements.reverse.approve',
  ),
  requireStockApproverRole,
  validate({ params: requestParams }),
  async (_req, res) => {
    const params = res.locals.validated?.params as z.infer<typeof requestParams>;
    await assertActionSite(res, params.requestId);
    const result = await approveStockAction(
      params.requestId,
      actorId(res),
      permissions(res),
      guard(res),
    );
    res.json({ data: stockResponse(permissions(res), result), meta: {} });
  },
);

inventoryRoutes.post(
  '/requests/:requestId/reject',
  requireAnyPermission(
    'inventory.opening.approve',
    'inventory.adjustments.approve',
    'inventory.movements.reverse.approve',
  ),
  requireStockApproverRole,
  validate({ params: requestParams, body: rejectStockActionSchema }),
  async (_req, res) => {
    const params = res.locals.validated?.params as z.infer<typeof requestParams>;
    await assertActionSite(res, params.requestId);
    const body = res.locals.validated?.body as z.infer<typeof rejectStockActionSchema>;
    const result = await rejectStockAction(
      params.requestId,
      actorId(res),
      permissions(res),
      body.reason,
      guard(res),
    );
    res.json({ data: stockResponse(permissions(res), result), meta: {} });
  },
);

inventoryRoutes.post(
  '/requests/:requestId/post',
  requireAnyPermission(
    'inventory.opening.post',
    'inventory.adjustments.post',
    'inventory.movements.reverse.post',
  ),
  requireStockApproverRole,
  validate({ params: requestParams }),
  async (_req, res) => {
    const params = res.locals.validated?.params as z.infer<typeof requestParams>;
    await assertActionSite(res, params.requestId);
    const result = await postStockAction(
      params.requestId,
      actorId(res),
      permissions(res),
      guard(res),
    );
    res.status(201).json({ data: stockResponse(permissions(res), result), meta: {} });
  },
);

inventoryRoutes.get(
  '/reconciliation',
  requirePermission('inventory.reconciliation.read'),
  async (_req, res) => {
    const result = await reconcileBalances(sites(res));
    const financial = permissions(res).includes('inventory.valuation.read');
    if (financial) return res.json({ data: result, meta: {} });
    const differences = result.differences
      .filter((d) => d.balanceQty !== d.ledgerQty || d.balanceQty !== d.layerQty)
      .map(({ itemId, locationId, balanceQty, ledgerQty, layerQty }) => ({
        itemId,
        locationId,
        balanceQty,
        ledgerQty,
        layerQty,
      }));
    return res.json({
      data: { checked: result.checked, differences, quantityOnly: true },
      meta: {},
    });
  },
);

inventoryRoutes.get(
  '/counts',
  requirePermission('inventory.counts.read'),
  validate({ query: stockCountQuerySchema }),
  async (_req, res) => {
    const query = res.locals.validated?.query as z.infer<typeof stockCountQuerySchema>;
    res.json({
      data: stockResponse(permissions(res), await listStockCounts(query, sites(res))),
      meta: {},
    });
  },
);

inventoryRoutes.get(
  '/counts/options/items',
  requirePermission('inventory.counts.freeze'),
  validate({ query: stockCountOptionQuerySchema }),
  async (_req, res) => {
    const query = res.locals.validated?.query as z.infer<typeof stockCountOptionQuerySchema>;
    res.json({ data: await listCountableItems(query), meta: {} });
  },
);

inventoryRoutes.get(
  '/counts/options/locations',
  requirePermission('inventory.counts.freeze'),
  validate({ query: stockCountOptionQuerySchema }),
  async (_req, res) => {
    const query = res.locals.validated?.query as z.infer<typeof stockCountOptionQuerySchema>;
    res.json({ data: await listCountLocations(query, sites(res)), meta: {} });
  },
);

inventoryRoutes.get(
  '/counts/:countId',
  requirePermission('inventory.counts.read'),
  validate({ params: countParams }),
  async (_req, res) => {
    const { countId } = res.locals.validated?.params as z.infer<typeof countParams>;
    await assertCountSite(res, countId);
    res.json({ data: stockResponse(permissions(res), await getStockCount(countId)), meta: {} });
  },
);

inventoryRoutes.post(
  '/counts',
  requirePermission('inventory.counts.freeze'),
  validate({ body: freezeStockCountSchema }),
  async (_req, res) => {
    const body = res.locals.validated?.body as z.infer<typeof freezeStockCountSchema>;
    checkSite(sites(res), body.locationId);
    res.status(201).json({
      data: stockResponse(permissions(res), await freezeStockCount(body, actorId(res), guard(res))),
      meta: {},
    });
  },
);

inventoryRoutes.patch(
  '/counts/:countId/entry',
  requirePermission('inventory.counts.enter'),
  validate({ params: countParams, body: enterStockCountSchema }),
  async (_req, res) => {
    const { countId } = res.locals.validated?.params as z.infer<typeof countParams>;
    await assertCountSite(res, countId);
    const body = res.locals.validated?.body as z.infer<typeof enterStockCountSchema>;
    res.json({
      data: stockResponse(
        permissions(res),
        await enterStockCount(countId, body, actorId(res), guard(res)),
      ),
      meta: {},
    });
  },
);

inventoryRoutes.patch(
  '/counts/:countId/serial-entry',
  requirePermission('inventory.counts.enter'),
  validate({ params: countParams, body: enterSerialStockCountSchema }),
  async (_req, res) => {
    const { countId } = res.locals.validated?.params as z.infer<typeof countParams>;
    const body = res.locals.validated?.body as z.infer<typeof enterSerialStockCountSchema>;
    await assertCountSite(res, countId);
    res.json({
      data: stockResponse(
        permissions(res),
        await enterSerialStockCount(countId, body, actorId(res), guard(res)),
      ),
      meta: {},
    });
  },
);

inventoryRoutes.post(
  '/counts/:countId/approve',
  requirePermission('inventory.counts.approve'),
  requireStockApproverRole,
  validate({ params: countParams }),
  async (_req, res) => {
    const { countId } = res.locals.validated?.params as z.infer<typeof countParams>;
    await assertCountSite(res, countId);
    res.json({
      data: stockResponse(
        permissions(res),
        await approveStockCount(countId, actorId(res), guard(res)),
      ),
      meta: {},
    });
  },
);

inventoryRoutes.post(
  '/counts/:countId/reject',
  requirePermission('inventory.counts.approve'),
  requireStockApproverRole,
  validate({ params: countParams, body: rejectStockCountSchema }),
  async (_req, res) => {
    const { countId } = res.locals.validated?.params as z.infer<typeof countParams>;
    await assertCountSite(res, countId);
    const { reason } = res.locals.validated?.body as z.infer<typeof rejectStockCountSchema>;
    res.json({
      data: stockResponse(
        permissions(res),
        await rejectStockCount(countId, actorId(res), reason, guard(res)),
      ),
      meta: {},
    });
  },
);

inventoryRoutes.post(
  '/counts/:countId/post',
  requirePermission('inventory.counts.post'),
  requireStockApproverRole,
  validate({ params: countParams }),
  async (_req, res) => {
    const { countId } = res.locals.validated?.params as z.infer<typeof countParams>;
    await assertCountSite(res, countId);
    res.status(201).json({
      data: stockResponse(
        permissions(res),
        await postStockCount(countId, actorId(res), guard(res)),
      ),
      meta: {},
    });
  },
);
