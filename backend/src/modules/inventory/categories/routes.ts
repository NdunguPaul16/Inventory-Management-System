import { Router, type Response } from 'express';
import {
  categoryQuerySchema,
  createCategorySchema,
  updateCategorySchema,
  objectIdSchema,
  z,
  type MasterDataQuery,
  type CreateCategoryInput,
  type UpdateCategoryInput,
} from '@ims/shared';
import { AppError } from '../../../lib/errors.js';
import { requirePermission } from '../../../middleware/require-permission.js';
import { validate } from '../../../middleware/validate.js';
import { createCategory, getCategory, listCategories, updateCategory } from './service.js';

const params = z.strictObject({ categoryId: objectIdSchema });
function actor(res: Response) {
  if (!res.locals.auth) throw AppError.unauthenticated();
  return String(res.locals.auth.userId);
}
export const categoryRoutes = Router();
categoryRoutes.use(requirePermission('inventory.categories.read'));
categoryRoutes.get('/', validate({ query: categoryQuerySchema }), async (_req, res) => {
  res.json({
    data: await listCategories(res.locals.validated?.query as MasterDataQuery),
    meta: {},
  });
});
categoryRoutes.get('/:categoryId', validate({ params }), async (_req, res) => {
  const { categoryId } = res.locals.validated?.params as z.infer<typeof params>;
  res.json({ data: await getCategory(categoryId), meta: {} });
});
categoryRoutes.post(
  '/',
  requirePermission('inventory.categories.create'),
  validate({ body: createCategorySchema }),
  async (_req, res) => {
    const data = await createCategory(
      res.locals.validated?.body as CreateCategoryInput,
      actor(res),
    );
    res.status(201).json({ data, meta: {} });
  },
);
categoryRoutes.patch(
  '/:categoryId',
  requirePermission('inventory.categories.update'),
  validate({ params, body: updateCategorySchema }),
  async (_req, res) => {
    const { categoryId } = res.locals.validated?.params as z.infer<typeof params>;
    res.json({
      data: await updateCategory(
        categoryId,
        res.locals.validated?.body as UpdateCategoryInput,
        actor(res),
      ),
      meta: {},
    });
  },
);
