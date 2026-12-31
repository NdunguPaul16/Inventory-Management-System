import { Router, type Response } from 'express';
import {
  createItemSchema,
  itemQuerySchema,
  unitReviewQuerySchema,
  objectIdSchema,
  updateItemSchema,
  z,
  type CreateItemInput,
  type ItemQuery,
  type UpdateItemInput,
} from '@ims/shared';
import { AppError } from '../../../lib/errors.js';
import { hasPermission, requirePermission } from '../../../middleware/require-permission.js';
import { validate } from '../../../middleware/validate.js';
import { createItem, getItem, listItems, updateItem } from './service.js';
import { readUnitPage } from './unit-review.js';
import { Item } from './model.js';

function canReadCategories(res: Response) {
  return hasPermission(res.locals.auth?.permissions ?? [], 'inventory.categories.read');
}
const paramsSchema = z.object({ itemId: objectIdSchema });

export const itemRoutes = Router();

itemRoutes.get(
  '/',
  requirePermission('inventory.items.read'),
  validate({ query: itemQuerySchema }),
  async (_req, res) => {
    res.json({
      data: await listItems(res.locals.validated?.query as ItemQuery, canReadCategories(res)),
      meta: {},
    });
  },
);

itemRoutes.get(
  '/unit-review',
  requirePermission('inventory.items.read'),
  validate({ query: unitReviewQuerySchema }),
  async (_req, res) => {
    const { before } = res.locals.validated?.query as z.infer<typeof unitReviewQuerySchema>;
    res.set('Cache-Control', 'private, no-store');
    res.json({ data: await readUnitPage(Item.db.db!, before), meta: {} });
  },
);

itemRoutes.get(
  '/:itemId',
  requirePermission('inventory.items.read'),
  validate({ params: paramsSchema }),
  async (_req, res) => {
    const { itemId } = res.locals.validated?.params as z.infer<typeof paramsSchema>;
    res.json({ data: await getItem(itemId, canReadCategories(res)), meta: {} });
  },
);

itemRoutes.post(
  '/',
  requirePermission('inventory.items.create'),
  validate({ body: createItemSchema }),
  async (_req, res) => {
    const actorId = res.locals.auth?.userId;
    if (!actorId) throw AppError.unauthenticated();
    const item = await createItem(
      res.locals.validated?.body as CreateItemInput,
      String(actorId),
      canReadCategories(res),
      res.locals.auth?.stockGuard,
    );
    res.status(201).json({ data: item, meta: {} });
  },
);

itemRoutes.patch(
  '/:itemId',
  requirePermission('inventory.items.update'),
  validate({ params: paramsSchema, body: updateItemSchema }),
  async (_req, res) => {
    const actorId = res.locals.auth?.userId;
    if (!actorId) throw AppError.unauthenticated();
    const { itemId } = res.locals.validated?.params as z.infer<typeof paramsSchema>;
    const item = await updateItem(
      itemId,
      res.locals.validated?.body as UpdateItemInput,
      String(actorId),
      canReadCategories(res),
    );
    res.json({ data: item, meta: {} });
  },
);
