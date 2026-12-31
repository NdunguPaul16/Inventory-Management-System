import { Router, type Response, type ErrorRequestHandler } from 'express';
import {
  commercialAction,
  settlementScope,
  settlementCommand,
  shiftCommand,
  pickingQuery,
  orderSelection,
  orderCommand,
  orderResponse,
  orderQuery,
  orderCopy,
  withdrawReview,
  confirmationCheck,
  commercialSubmission,
  commercialFilter,
  commercialHistory,
  commercialQueue,
  commercialResult,
  commercialEvidence,
  saleParams,
  privateReference,
  simulationCommand,
  creditCommand,
  workspaceQuery,
  billingQuery,
  z,
} from '@ims/shared';
import { requireAuthenticated } from '../../middleware/require-permission.js';
import { AppError } from '../../lib/errors.js';
import type { StockAssignment } from '../inventory/visibility.js';
import { confirm, history, readOrder, preview } from './sales-orders.js';
import { searchPicking, previewPicking } from './picking.js';
import { deliveryRoutes } from './delivery-routes.js';
import { assessInvoice } from './invoice-check.js';
import { simulate } from './invoice-simulation.js';
import { credits } from './credit-notes.js';
import { invoiceWorkspace } from './invoice-workspace.js';
import { billingReadiness } from './billing-readiness.js';
import { choices } from '../finance/access.js';
import { readCommercial } from '../finance/commercial.js';
import { settlement } from '../finance/settlement.js';
import { shifts } from '../finance/shifts.js';
import { isolated, type CommercialTrial } from './review-access.js';
import {
  submit,
  withdrawApproval,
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
  if (trial.tax) {
    if (trial.paymentEvidence && trial.tills)
      router.post('/shifts', async (req, res) => {
        res.set('Cache-Control', 'private, no-store');
        z.strictObject({}).parse(req.query);
        const response = await shifts(context(res), shiftCommand.parse(req.body));
        res.status(response.status).json(response.body);
      });
    if (trial.paymentEvidence)
      router.post('/settlement', async (req, res) => {
        res.set('Cache-Control', 'private, no-store');
        z.strictObject({}).parse(req.query);
        const response = await settlement(context(res), settlementCommand.parse(req.body));
        res.status(response.status).json(response.body);
      });
    router.post('/settlement/documents', async (req, res) => {
      res.set('Cache-Control', 'private, no-store');
      z.strictObject({}).parse(req.query);
      res.json(await readCommercial(context(res), settlementScope.parse(req.body)));
    });
    router.post('/settlement/options', async (req, res) => {
      res.set('Cache-Control', 'private, no-store');
      z.strictObject({}).parse(req.query);
      z.strictObject({}).parse(req.body);
      res.json(await choices(context(res)));
    });
    router.post('/simulations/review/:key/credits', async (req, res) => {
      res.set('Cache-Control', 'private, no-store');
      z.strictObject({}).parse(req.query);
      const result = await credits(
        context(res),
        privateReference.parse(req.params.key),
        creditCommand.parse(req.body),
      );
      res.status(result.status).json(result.body);
    });
    router.post('/simulations/billing', async (req, res) => {
      res.set('Cache-Control', 'private, no-store');
      z.strictObject({}).parse(req.query);
      res.json(await billingReadiness(context(res), billingQuery.parse(req.body)));
    });
    router.post('/simulations/workspace', async (req, res) => {
      res.set('Cache-Control', 'private, no-store');
      z.strictObject({}).parse(req.query);
      res.json(await invoiceWorkspace(context(res), workspaceQuery.parse(req.body)));
    });
    for (const mode of ['prepare', 'review', 'billing'] as const) {
      const path = '/simulations/' + mode + '/:key';
      for (const method of ['get', 'post'] as const) {
        router[method](path, async (req, res) => {
          res.set('Cache-Control', 'private, no-store');
          z.strictObject({}).parse(req.query);
          const scope =
            mode !== 'review'
              ? {
                  orderId: saleParams.shape.id.parse(req.params.key),
                  ...(mode === 'billing' && { billing: true as const }),
                }
              : { reference: privateReference.parse(req.params.key) };
          const result = await simulate(
            context(res),
            scope,
            method === 'post' ? simulationCommand.parse(req.body) : undefined,
          );
          res.status(result.status).json(result.body);
        });
      }
    }
    router.use('/deliveries', deliveryRoutes(context));
    router.post('/picking/search', async (req, res) => {
      res.json(await searchPicking(context(res), pickingQuery.parse(req.body)));
    });
    router.get('/picking/:id', async (req, res) => {
      res.json(await previewPicking(context(res), saleParams.parse(req.params).id));
    });
    router.post('/orders/preview', async (req, res) => {
      res.json({ data: await preview(context(res), orderSelection.parse(req.body)) });
    });
    router.post('/orders/confirm', async (req, res) => {
      const result = await confirm(context(res), orderCommand.parse(req.body));
      res.status(result.created ? 201 : 200).json(orderResponse.parse({ data: result.data }));
    });
    router.post('/orders/search', async (req, res) => {
      res.json(await history(context(res), orderQuery.parse(req.body)));
    });
    router.get('/orders/:id/invoice-check', async (req, res) => {
      res.set('Cache-Control', 'private, no-store');
      z.strictObject({}).parse(req.query);
      res.json(await assessInvoice(context(res), saleParams.parse(req.params).id));
    });
    router.get('/orders/:id', async (req, res) => {
      res.json({ data: await readOrder(context(res), saleParams.parse(req.params).id) });
    });
    router.post('/orders/:id/copy', async (req, res) => {
      res.json({
        data: await readOrder(
          context(res),
          saleParams.parse(req.params).id,
          orderCopy.parse(req.body).format,
        ),
      });
    });
    router.post('/:id/withdraw', async (req, res) => {
      res.json(
        commercialResult.parse({
          data: await withdrawApproval(
            context(res),
            saleParams.parse(req.params).id,
            withdrawReview.parse(req.body),
          ),
        }),
      );
    });
  }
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
