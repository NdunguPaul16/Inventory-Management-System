import { Router, type Response, type ErrorRequestHandler } from 'express';
import {
  commercialAction,
  confirmationCheck,
  commercialSubmission,
  commercialFilter,
  commercialHistory,
  commercialQueue,
  commercialResult,
  commercialEvidence,
  saleParams,
  z,
} from '@ims/shared';
import { requireAuthenticated } from '../../middleware/require-permission.js';
import { AppError } from '../../lib/errors.js';
import type { StockAssignment } from '../inventory/visibility.js';
import { isolated, type CommercialTrial } from './review-access.js';
import {
  submit,
  ownHistory,
  directory,
  inspect,
  decideReview,
  checkConfirmation,
} from './commercial.js';

export function commercialRoutes(trial: CommercialTrial, assign: StockAssignment) {
  isolated(trial);
  const router = Router();
  const context = (res: Response) => ({ auth: res.locals.auth!, trial, assign });
  router.use(requireAuthenticated);
  router.post('/', async (req, res) => {
    const data = await submit(context(res), commercialSubmission.parse(req.body));
    res.json(commercialResult.parse({ data }));
  });
  router.post('/history', async (req, res) => {
    const data = await ownHistory(context(res), commercialSubmission.parse(req.body));
    res.json(commercialHistory.parse({ data }));
  });
  router.get('/', async (req, res) => {
    const { warehouseId, before } = commercialFilter.parse(req.query);
    res.json(commercialQueue.parse(await directory(context(res), warehouseId, before)));
  });
  router.get('/:id', async (req, res) => {
    const data = await inspect(context(res), saleParams.parse(req.params).id);
    res.json(commercialEvidence.parse({ data }));
  });
  router.post('/:id/confirmation-check', async (req, res) => {
    const data = await checkConfirmation(
      context(res),
      saleParams.parse(req.params).id,
      commercialSubmission.parse(req.body),
    );
    res.json(confirmationCheck.parse({ data }));
  });
  router.post('/:id/decision', async (req, res) => {
    const data = await decideReview(
      context(res),
      saleParams.parse(req.params).id,
      commercialAction.parse(req.body),
    );
    res.json(commercialResult.parse({ data }));
  });
  const safe: ErrorRequestHandler = (err, _req, _res, next) => {
    if (err instanceof AppError) {
      if (err.status === 429) return next(err);
      if (err.status === 403) return next(AppError.forbidden());
      if (err.status === 404) return next(AppError.notFound());
      if (err.status === 409 || err.status === 400)
        return next(AppError.conflict('Check the latest draft, stock and selling terms.'));
    }
    if (err instanceof z.ZodError) return next(AppError.badRequest('Check the review selection.'));
    return next(new AppError(500, 'INTERNAL_ERROR', 'Commercial review unavailable.'));
  };
  router.use(safe);
  return router;
}
