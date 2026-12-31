import { Router } from 'express';
import {
  quantitySource,
  receiptQuery,
  receiptOrderQuery,
  receiptCommand,
  poId,
  z,
} from '@ims/shared';
import { requireAuthenticated } from '../../middleware/require-permission.js';
import { scope } from './storage.js';
import { execute, source, listNotes, listOrders, details, evidence } from './service.js';
export const receivingRoutes = Router();
const r = receivingRoutes;
r.use(requireAuthenticated);
r.get('/access', async (_req, res) => {
  res.json({ data: (await scope(res.locals.auth!)).actions });
});
r.get('/orders', async (req, res) => {
  res.json(await listOrders(await scope(res.locals.auth!), receiptOrderQuery.parse(req.query)));
});
r.get('/orders/:id', async (req, res) => {
  const actor = await scope(res.locals.auth!);
  const data = await source(actor, poId.parse(req.params).id);
  if (actor.actions.includes('costs.read')) return res.json({ data });
  const lines = data.order.lines.map((line) => ({
    ...line,
    costReviewRequired:
      line.taxCents !== 0 || line.totalCents !== line.grossCents - line.discountCents,
  }));
  return res.json({ data: quantitySource.parse({ ...data, order: { ...data.order, lines } }) });
});
r.get('/', async (req, res) => {
  res.json(await listNotes(await scope(res.locals.auth!), receiptQuery.parse(req.query)));
});
r.get('/:id', async (req, res) => {
  res.json({ data: await details(await scope(res.locals.auth!), poId.parse(req.params).id) });
});
r.get('/:id/history', async (req, res) => {
  const { before } = z
    .strictObject({ before: z.coerce.number().int().positive().optional() })
    .parse(req.query);
  res.json({ data: await evidence(res.locals.auth!, poId.parse(req.params).id, 'audit', before) });
});
for (const action of ['export', 'reconcile'] as const)
  r.post('/:id/' + action, async (req, res) => {
    res.json({ data: await evidence(res.locals.auth!, poId.parse(req.params).id, action) });
  });
r.post(['/', '/:id/actions'], async (req, res) => {
  const id = req.params.id === undefined ? undefined : poId.parse(req.params).id;
  const saved = await execute(res.locals.auth!, id, receiptCommand.parse(req.body));
  res.status(id ? 200 : 201).json({ data: saved });
});
