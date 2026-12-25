import { Router, type Response, type ErrorRequestHandler } from 'express';
import {
  deliveryAction,
  deliveryCopy,
  deliveryPlan,
  deliverySave,
  saleParams,
  saleRevisionParams,
  z,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { delivery } from './delivery.js';
import { DeliveryConflict } from './delivery-plan.js';
import type { ReviewContext } from './review-access.js';

export function deliveryRoutes(context: (res: Response) => ReviewContext) {
  const router = Router();
  async function send(res: Response, id: string, selection: Parameters<typeof delivery>[2]) {
    const result = await delivery(context(res), id, selection);
    res.status(result.status).json(result.body);
  }
  router.get('/:id', (req, res) => send(res, saleParams.parse(req.params).id, { kind: 'read' }));
  router.get('/:id/revisions/:version', (req, res) => {
    const { id, version } = saleRevisionParams.parse(req.params);
    return send(res, id, { kind: 'read', version });
  });
  router.post('/:id/preview', (req, res) =>
    send(res, saleParams.parse(req.params).id, {
      kind: 'preview',
      input: deliveryPlan.parse(req.body),
    }),
  );
  router.post('/:id/save', (req, res) =>
    send(res, saleParams.parse(req.params).id, {
      kind: 'save',
      input: deliverySave.parse(req.body),
    }),
  );
  router.post('/:id/check', (req, res) =>
    send(res, saleParams.parse(req.params).id, {
      kind: 'check',
      ...deliveryAction.parse(req.body),
    }),
  );
  router.post('/:id/copy', (req, res) => {
    const { version, format } = deliveryCopy.parse(req.body);
    return send(res, saleParams.parse(req.params).id, { kind: format, version });
  });
  const safe: ErrorRequestHandler = (error, _req, res, next) => {
    const issue =
      error instanceof DeliveryConflict
        ? error
        : error instanceof z.ZodError
          ? AppError.badRequest('Check delivery lines, serials and revision.')
          : error instanceof AppError && error.status === 409
            ? AppError.conflict('Review the order and current stock.')
            : null;
    if (!issue) return next(error);
    res.status(issue.status).json({ error: { code: issue.code, message: issue.message } });
  };
  router.use(safe);
  return router;
}
