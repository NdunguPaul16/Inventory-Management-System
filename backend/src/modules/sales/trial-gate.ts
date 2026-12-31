import type { RequestHandler } from 'express';
import { isolated, type CommercialTrial } from './review-access.js';
import { AppError } from '../../lib/errors.js';

// A single isolated application owns all writes for this fictional scenario.
// Review, withdrawal, confirmation and draft edits contend on the Mongo fence.
// Exclude other API writers during a confirmation, including logout/revocation.
// A broken connection cannot release an in-flight write early: retire this trial.
const gates = new WeakMap<CommercialTrial['db'], { tail: Promise<void>; retired: boolean }>();
export function trialGate(trial: CommercialTrial): RequestHandler {
  isolated(trial);
  const gate = gates.get(trial.db) ?? { tail: Promise.resolve(), retired: false };
  gates.set(trial.db, gate);
  return async (req, res, next) => {
    if (
      ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ||
      // Closing an overview aborts its read-only counts. Copies still contend
      // with other writers because they record restricted audit evidence.
      (req.method === 'POST' &&
        (req.path === '/api/v1/reports/run' ||
          req.path === '/api/v1/sales/reviews/simulations/billing' ||
          req.path === '/api/v1/sales/reviews/simulations/workspace') &&
        (req.body?.format === undefined || req.body.format === 'screen')) ||
      (req.method === 'POST' &&
        /^\/api\/v1\/sales\/(drafts\/(search|items|[a-f0-9]+\/availability)|pricing\/resolve|reviews\/(history|picking\/search|orders\/(preview|search)|[a-f0-9]+\/confirmation-check))$/.test(
          req.path,
        ))
    )
      return next();
    const prior = gate.tail;
    let release!: () => void;
    gate.tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prior;
    if (gate.retired || res.destroyed) {
      release();
      return next(new AppError(503, 'SERVICE_UNAVAILABLE', 'Restart the isolated trial.'));
    }
    res.once('finish', release);
    res.once('close', () => {
      if (!res.writableFinished) gate.retired = true;
      release();
    });
    next();
  };
}
