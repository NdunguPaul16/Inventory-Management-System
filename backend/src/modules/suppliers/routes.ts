import { Router } from 'express';
import {
  supplierActivityQuerySchema,
  supplierCreateSchema,
  supplierDuplicateQuerySchema,
  supplierIdParamsSchema,
  supplierListQuerySchema,
  supplierUpdateSchema,
  type z,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { requirePermission } from '../../middleware/require-permission.js';
import { validate } from '../../middleware/validate.js';
import {
  createSupplier,
  findPotentialDuplicates,
  getSupplier,
  listSupplierActivity,
  listSuppliers,
  updateSupplier,
} from './service.js';

function actorId(value: unknown): string {
  if (!value) throw AppError.unauthenticated();
  return String(value);
}

export const supplierRoutes = Router();
supplierRoutes.get(
  '/',
  requirePermission('suppliers.read'),
  validate({ query: supplierListQuerySchema }),
  async (_req, res) => {
    const query = res.locals.validated!.query as z.infer<typeof supplierListQuerySchema>;
    res.json(await listSuppliers(query));
  },
);
supplierRoutes.get(
  '/duplicates',
  requirePermission('suppliers.read'),
  validate({ query: supplierDuplicateQuerySchema }),
  async (_req, res) => {
    const query = res.locals.validated!.query as z.infer<typeof supplierDuplicateQuerySchema>;
    res.json({ data: await findPotentialDuplicates(query), meta: {} });
  },
);
supplierRoutes.post(
  '/',
  requirePermission('suppliers.create'),
  validate({ body: supplierCreateSchema }),
  async (_req, res) => {
    const supplier = await createSupplier(
      res.locals.validated!.body as z.infer<typeof supplierCreateSchema>,
      actorId(res.locals.auth?.userId),
      res.locals.auth?.stockGuard,
    );
    res.status(201).json({ data: supplier, meta: {} });
  },
);
supplierRoutes.get(
  '/:id/activity',
  requirePermission('suppliers.activity.read'),
  validate({ params: supplierIdParamsSchema, query: supplierActivityQuerySchema }),
  async (_req, res) => {
    const params = res.locals.validated!.params as z.infer<typeof supplierIdParamsSchema>;
    const query = res.locals.validated!.query as z.infer<typeof supplierActivityQuerySchema>;
    res.json(await listSupplierActivity(params.id, query));
  },
);
supplierRoutes.get(
  '/:id',
  requirePermission('suppliers.read'),
  validate({ params: supplierIdParamsSchema }),
  async (_req, res) => {
    const params = res.locals.validated!.params as z.infer<typeof supplierIdParamsSchema>;
    res.json({ data: await getSupplier(params.id), meta: {} });
  },
);
supplierRoutes.patch(
  '/:id',
  requirePermission('suppliers.update'),
  validate({ params: supplierIdParamsSchema, body: supplierUpdateSchema }),
  async (_req, res) => {
    const params = res.locals.validated!.params as z.infer<typeof supplierIdParamsSchema>;
    const input = res.locals.validated!.body as z.infer<typeof supplierUpdateSchema>;
    res.json({
      data: await updateSupplier(params.id, input, actorId(res.locals.auth?.userId)),
      meta: {},
    });
  },
);
