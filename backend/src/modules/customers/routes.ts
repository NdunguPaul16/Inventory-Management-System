import { Router, type ErrorRequestHandler } from 'express';
import {
  customerCreate,
  customerParams,
  customerQuery,
  z,
  type CustomerCreate,
  type CustomerQuery,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { requirePermission } from '../../middleware/require-permission.js';
import { validate } from '../../middleware/validate.js';
import { readCustomer, searchCustomers, selectCustomer } from './directory.js';
import { createCustomer, profile } from './service.js';

export const customerRoutes = Router();
customerRoutes.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
customerRoutes.use(requirePermission('customers.read'));
// Keep customer search terms out of request URLs and access logs.
customerRoutes.post('/search', validate({ body: customerQuery }), async (_req, res) => {
  res.json(await searchCustomers(res.locals.validated!.body as CustomerQuery));
});
customerRoutes.post(
  '/',
  requirePermission('customers.create'),
  validate({ body: customerCreate }),
  async (_req, res) => {
    const result = await createCustomer(
      res.locals.validated!.body as CustomerCreate,
      String(res.locals.auth!.userId),
    );
    res.status(result.created ? 201 : 200).json({ data: result.data, meta: {} });
  },
);
customerRoutes.get('/:id/selection', async (req, res) => {
  res.json({ data: await selectCustomer(customerParams.parse(req.params).id), meta: {} });
});
customerRoutes.get('/:id', async (req, res) => {
  res.json({ data: profile(await readCustomer(customerParams.parse(req.params).id)), meta: {} });
});

// Reject raw database errors and unknown input keys without echoing submitted values.
const safeError: ErrorRequestHandler = (error, _req, _res, next) => {
  if (error instanceof AppError) return next(error);
  if (error instanceof z.ZodError)
    return next(new AppError(400, 'VALIDATION_ERROR', 'Check the customer fields and try again.'));
  return next(new AppError(500, 'INTERNAL_ERROR', 'Unable to complete the customer request.'));
};
customerRoutes.use(safeError);
