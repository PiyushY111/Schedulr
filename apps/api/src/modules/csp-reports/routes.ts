import express, { Router } from 'express';

import { ErrorCode } from '@scheduler/shared';

import { AppError } from '../../lib/errors';
import { ipKey } from '../../lib/ip';
import { rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';

import type { CspReportService } from './service';

const REPORT_TYPES = ['application/csp-report', 'application/reports+json'];
const REPORT_BODY_LIMIT = '10kb';

/**
 * Anonymous `POST /api/v1/csp-reports` (browsers send it, without cookies or CSRF tokens). Only
 * the two report media types are read, capped at 10 KB; the answer is always 204 since browsers
 * ignore it. Rate limited per IP before the body is read.
 */
export function cspReportRoutes(
  service: Pick<CspReportService, 'record'>,
  limiter: PolicyLimiter,
): Router {
  const router = Router();
  router.post(
    '/csp-reports',
    rateLimit(limiter, ipKey),
    (req, _res, next) => {
      if (req.is(REPORT_TYPES) === false) {
        next(new AppError(ErrorCode.VALIDATION_FAILED, 415, 'Unsupported report type'));
        return;
      }
      next();
    },
    express.json({ type: REPORT_TYPES, limit: REPORT_BODY_LIMIT, strict: false }),
    (req, res) => {
      service.record(req.body as unknown);
      res.status(204).end();
    },
  );
  return router;
}
