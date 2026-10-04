import type { RequestHandler } from 'express';

import { API_CSP } from '@scheduler/shared/security';

/** One year, subdomains included; `preload` waits until 30 days stable (Phase 8 decision D6). */
const HSTS = 'max-age=31536000; includeSubDomains';

const API_HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': API_CSP,
  'Strict-Transport-Security': HSTS,
  'X-Content-Type-Options': 'nosniff',
  // Manage-link tokens travel in URLs: never send any part of them onwards.
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-site',
  // Legacy fallback for `frame-ancestors 'none'`.
  'X-Frame-Options': 'DENY',
};

/**
 * Headers for every API response, 404s and 500s included (registered before any route). The API
 * only serves JSON and files, so its CSP lets nothing load. Replaces Phase 1's bare `helmet()`.
 */
export function securityHeaders(): RequestHandler {
  return (_req, res, next) => {
    res.removeHeader('X-Powered-By');
    res.set(API_HEADERS);
    next();
  };
}

/**
 * Bull Board (owner-only, `/admin/queues`) is a prebuilt React app: external scripts from its own
 * static path, but an inline `<style>`, inline `style=""` attributes, Google Fonts and a `<base>`
 * tag. It gets this relaxed policy on its path only; scripts stay `'self'` (its inline
 * `<script type="application/json">` config is data, not executed).
 */
export const BULL_BOARD_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join('; ');

export function bullBoardHeaders(): RequestHandler {
  return (_req, res, next) => {
    res.setHeader('Content-Security-Policy', BULL_BOARD_CSP);
    next();
  };
}
