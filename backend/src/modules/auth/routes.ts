import { Router, type RequestHandler } from 'express';
import { authUserResponseSchema, loginSchema } from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { operationalProfile } from '../purchases/operational-access.js';
import type { OperationalTrust } from '../purchases/policy.js';
import { requireAuthenticated } from '../../middleware/require-permission.js';
import { validate } from '../../middleware/validate.js';
import {
  authenticateCredentials,
  refreshCookieOptions,
  refreshSession,
  revokeRefreshSession,
  type AuthConfig,
} from './service.js';

const REFRESH_COOKIE = 'ims_refresh';

export function authRoutes(
  config: AuthConfig,
  loginLimiter: RequestHandler,
  eligible?: (id: string) => boolean | Promise<boolean>,
  trust?: OperationalTrust | null,
): Router {
  const router = Router();

  router.post('/login', validate({ body: loginSchema }), loginLimiter, async (_req, res) => {
    const result = await authenticateCredentials(res.locals.validated!.body as never, config);
    res.cookie(REFRESH_COOKIE, result.refreshToken, refreshCookieOptions(config));
    const user = trust ? await operationalProfile(result.user, trust) : result.user;
    res.json({ data: { user, accessToken: result.accessToken }, meta: {} });
  });

  router.post('/refresh', async (req, res) => {
    const refreshToken = req.cookies?.[REFRESH_COOKIE];
    if (typeof refreshToken !== 'string')
      throw AppError.unauthenticated('Refresh session is required');
    const result = await refreshSession(refreshToken, config);
    res.cookie(REFRESH_COOKIE, result.refreshToken, refreshCookieOptions(config));
    const user = trust ? await operationalProfile(result.user, trust) : result.user;
    res.json({ data: { user, accessToken: result.accessToken }, meta: {} });
  });

  router.post('/logout', async (req, res) => {
    const refreshToken = req.cookies?.[REFRESH_COOKIE];
    if (typeof refreshToken === 'string') await revokeRefreshSession(refreshToken, config);
    res.clearCookie(REFRESH_COOKIE, refreshCookieOptions(config));
    res.status(204).end();
  });

  router.get('/me', requireAuthenticated, async (_req, res) => {
    const user = res.locals.authUser;
    if (!user) throw AppError.unauthenticated();
    res.set('Cache-Control', 'private, no-store');
    const data = (await eligible?.(user.id)) ? { ...user, advancedExperience: true } : user;
    res.json(authUserResponseSchema.parse({ data, meta: {} }));
  });

  return router;
}
