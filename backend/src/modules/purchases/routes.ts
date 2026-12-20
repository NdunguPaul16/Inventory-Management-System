import { Router } from 'express';
import { poCommand, poQuery, poId, poLookup, z } from '@ims/shared';
import { requireAuthenticated } from '../../middleware/require-permission.js';
import { orderScope, requireAction } from './authority.js';
import { listOrders, orderDetails, executeOrder, evidence, lookup } from './service.js';

export const orderRoutes = Router();
orderRoutes.use(requireAuthenticated);
orderRoutes.get('/access', async (_req, res) => {
  const scope = await orderScope(String(res.locals.auth!.userId));
  res.json({ data: scope.actions });
});
orderRoutes.get('/', async (req, res) => {
  const scope = await orderScope(String(res.locals.auth!.userId));
  requireAction(scope, 'read');
  res.json(await listOrders(scope, poQuery.parse(req.query)));
});
orderRoutes.get('/choices', async (req, res) => {
  const scope = await orderScope(String(res.locals.auth!.userId));
  requireAction(scope, 'read');
  res.json({ data: await lookup(scope, poLookup.parse(req.query)) });
});
orderRoutes.get('/:id', async (req, res) => {
  const scope = await orderScope(String(res.locals.auth!.userId));
  requireAction(scope, 'read');
  res.json({ data: await orderDetails(poId.parse(req.params).id, scope) });
});
orderRoutes.get('/:id/history', async (req, res) => {
  const { before } = z
    .strictObject({ before: z.coerce.number().int().positive().optional() })
    .parse(req.query);
  res.json({
    data: await evidence(
      poId.parse(req.params).id,
      String(res.locals.auth!.userId),
      'audit',
      before,
    ),
  });
});
orderRoutes.post('/:id/export', async (req, res) => {
  res.json({
    data: await evidence(poId.parse(req.params).id, String(res.locals.auth!.userId), 'export'),
  });
});
orderRoutes.post(['/', '/:id/actions'], async (req, res) => {
  const id = req.params.id === undefined ? undefined : poId.parse(req.params).id;
  const data = await executeOrder(String(res.locals.auth!.userId), id, poCommand.parse(req.body));
  res.status(id ? 200 : 201).json({ data });
});
