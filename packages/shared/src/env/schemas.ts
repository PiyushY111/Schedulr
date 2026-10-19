import { z } from 'zod';

import { botShape, refineBot, withBotDefaults } from './bot';
import { apiCalendarShape, calendarShape, refineCalendar } from './calendar';
import {
  apiMailerIdentityShape,
  DEV_EMAIL_VERP_SECRET,
  emailShape,
  mailerShape,
  refineEmail,
  refineUnsubscribeSecret,
  unsubscribeShape,
  withEmailDefaults,
  withUnsubscribeDefault,
} from './email';
import {
  booleanString,
  cookieName,
  csvUrls,
  httpUrl,
  isHttps,
  logLevel,
  nodeEnv,
  optional,
  port,
  positiveInt,
  postgresUrl,
  redisUrl,
} from './parsers';
import { apiPushShape, refineWorkerPush, workerPushShape } from './push';
import { refineSnippets, snippetShape, withSnippetDefault } from './snippets';
import { refineTokenKeys, tokenKeysShape, withTokenKeyDefaults } from './token-keys';
import { refineTracking, retentionShape, trackingShape, withTrackingDefault } from './tracking';

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000;
const DEFAULT_WORKER_CONCURRENCY = 5;
const MIN_CSRF_SECRET_LENGTH = 32;
/** OWASP Password Storage Cheat Sheet: argon2id m=19 MiB, t=2, p=1. */
const OWASP_ARGON2_MEMORY_KIB = 19_456;
const MIN_ARGON2_MEMORY_KIB = 1_024;
const MAX_ARGON2_MEMORY_KIB = 1_048_576;
const HOST_COOKIE_PREFIX = '__Host-';
/** Dev: the Vite proxy is the one hop in front of the API. */
/**
 * Multi-user (2026-10-16): the operator's emails (comma-separated). Such an account becomes admin
 * once its email is verified; never "whoever signed up first", which a stranger could win on a
 * fresh deploy. The API guards admin areas with it; the worker sends delivery alerts to it.
 */
const adminEmails = z
  .string()
  .default('')
  .transform((raw) =>
    raw
      .split(',')
      .map((part) => part.trim().toLowerCase())
      .filter((part) => part.length > 0),
  )
  .pipe(z.array(z.email()));

const DEFAULT_TRUST_PROXY_HOPS = 1;
const MAX_TRUST_PROXY_HOPS = 10;

const shutdownTimeoutMs = z.coerce
  .number()
  .int()
  .min(1_000)
  .max(60_000)
  .default(DEFAULT_SHUTDOWN_TIMEOUT_MS);

export const baseEnvSchema = z.object({
  NODE_ENV: nodeEnv.default('development'),
  LOG_LEVEL: logLevel.default('info'),
  DATABASE_URL: postgresUrl,
  REDIS_URL: redisUrl,
});

const STORAGE_SETTINGS = [
  'STORAGE_ENDPOINT',
  'STORAGE_BUCKET',
  'STORAGE_ACCESS_KEY_ID',
  'STORAGE_SECRET_ACCESS_KEY',
] as const;

const apiEnvObject = baseEnvSchema.extend({
  ...unsubscribeShape,
  ...apiPushShape,
  // Phase 10 M8: verifies open/click tokens; the flag tells the settings page tracking exists.
  ...trackingShape,
  // Phase 10 M9: the mailer identity the Email domain records are printed for.
  ...apiMailerIdentityShape,
  API_PORT: port.default(3100),
  API_PUBLIC_URL: httpUrl,
  WEB_PUBLIC_URL: httpUrl,
  CORS_ORIGINS: csvUrls,
  /**
   * Phase 12: the embed site (e.g. `https://embed.schedulr.example`). Booking forms framed there
   * solve Turnstile on that host, so the API accepts its tokens too. Unset = no embed site.
   */
  EMBED_PUBLIC_URL: optional(httpUrl),
  BULL_BOARD_ENABLED: booleanString.default(false),
  SHUTDOWN_TIMEOUT_MS: shutdownTimeoutMs,
  /** Reverse-proxy hops in front of the API (Express `trust proxy`); decides the client IP. */
  TRUST_PROXY: optional(z.coerce.number().int().min(0).max(MAX_TRUST_PROXY_HOPS)),
  /**
   * Phase 8 M1: peers (CIDRs, comma-separated) whose `CF-Connecting-IP` header is believed.
   * Unset: the header is ignored. Checked by the API at startup (lib/rate-limit/client-ip.ts).
   */
  TRUSTED_PROXY_CIDRS: optional(z.string()),
  /** Phase 8 M0: fraction of CSP violation reports that get logged (0–1). */
  CSP_REPORT_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(1),
  /** Multi-user (2026-10-16): `open` lets anyone sign up; `closed` turns sign-up off. */
  SIGNUP_MODE: z.enum(['open', 'closed']).default('open'),
  ADMIN_EMAILS: adminEmails,
  /** Set by Render on every deploy; `/meta` reports it so the deploy workflow knows it is live. */
  RENDER_GIT_COMMIT: optional(z.string().regex(/^[0-9a-f]{7,40}$/)),

  // Sessions and CSRF
  SESSION_COOKIE_NAME: cookieName.default('sid'),
  SESSION_IDLE_DAYS: positiveInt.max(365).default(14),
  SESSION_ABSOLUTE_DAYS: positiveInt.max(365).default(30),
  CSRF_SECRET: optional(z.string().min(MIN_CSRF_SECRET_LENGTH)),
  ARGON2_MEMORY_KIB: z.coerce
    .number()
    .int()
    .min(MIN_ARGON2_MEMORY_KIB)
    .max(MAX_ARGON2_MEMORY_KIB)
    .default(OWASP_ARGON2_MEMORY_KIB),

  // Google sign-in: disabled unless both credentials are set
  GOOGLE_CLIENT_ID: optional(z.string()),
  GOOGLE_CLIENT_SECRET: optional(z.string()),
  GOOGLE_REDIRECT_URI: optional(httpUrl),

  /**
   * File storage: any S3-compatible bucket (Backblaze B2, Cloudflare R2, AWS S3). The bucket stays
   * private; the API serves avatars itself. All four settings or none; in-memory storage outside
   * production when absent. Region: `auto` for R2, the endpoint's region for B2 (`us-west-004`).
   */
  STORAGE_ENDPOINT: optional(httpUrl),
  STORAGE_REGION: z.string().min(1).default('auto'),
  STORAGE_BUCKET: optional(z.string()),
  STORAGE_ACCESS_KEY_ID: optional(z.string()),
  STORAGE_SECRET_ACCESS_KEY: optional(z.string()),
  /** Key prefix for avatars, so one bucket can hold several environments. */
  STORAGE_AVATAR_PREFIX: z
    .string()
    .regex(/^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/)
    .default('avatars'),

  // Public slots (Phase 4): cache freshness and per-IP limit
  SLOTS_CACHE_TTL_SEC: z.coerce.number().int().min(1).max(3600).default(60),
  PUBLIC_SLOTS_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).max(10_000).default(60),
  /**
   * Phase 9 M4/M5: enforce owner-wide scheduling rules in the slot engine and at booking time.
   * Stands in for the deferred Phase 8 `global-rules` flag; CRUD works either way, so rules can
   * be prepared before enabling. Vacations and the pause switch always apply.
   */
  GLOBAL_RULES_ENABLED: booleanString.default(true),

  // Soft holds (Phase 6 M3): a picked slot is hidden from others while the form is filled in
  SLOT_HOLD_TTL_SEC: z.coerce.number().int().min(1).max(3600).default(300),
  SLOT_HOLD_MAX_PER_HOST: z.coerce.number().int().min(1).max(10_000).default(50),

  ...tokenKeysShape,
  // Google Calendar (Phase 5): uses GOOGLE_CLIENT_ID/SECRET above with calendar scopes
  ...apiCalendarShape,
  // Booking-form bot protection (Phase 8 M2): Turnstile + signed form timestamp
  ...botShape,
  // Phase 11 M6: HMAC keys for the signed `/q/:token` links of shared-availability snippets
  ...snippetShape,
});

type ApiEnvShape = z.infer<typeof apiEnvObject>;

function refineSessions(env: ApiEnvShape, ctx: z.RefinementCtx): void {
  if (env.SESSION_ABSOLUTE_DAYS < env.SESSION_IDLE_DAYS) {
    ctx.addIssue({
      code: 'custom',
      path: ['SESSION_ABSOLUTE_DAYS'],
      message: 'Must be greater than or equal to SESSION_IDLE_DAYS',
    });
  }
}

function refineGoogle(env: ApiEnvShape, ctx: z.RefinementCtx): void {
  const hasId = env.GOOGLE_CLIENT_ID !== undefined;
  const hasSecret = env.GOOGLE_CLIENT_SECRET !== undefined;
  if (hasId !== hasSecret) {
    ctx.addIssue({
      code: 'custom',
      path: [hasId ? 'GOOGLE_CLIENT_SECRET' : 'GOOGLE_CLIENT_ID'],
      message: 'Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither',
    });
  }
  if (hasId && hasSecret && env.GOOGLE_REDIRECT_URI === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['GOOGLE_REDIRECT_URI'],
      message: 'Required when Google sign-in is enabled',
    });
  }
}

function refineStorage(env: ApiEnvShape, ctx: z.RefinementCtx): void {
  const missing = STORAGE_SETTINGS.filter((key) => env[key] === undefined);
  const partial = missing.length > 0 && missing.length < STORAGE_SETTINGS.length;
  if (!partial && !(missing.length > 0 && env.NODE_ENV === 'production')) return;

  const message = partial ? 'Set every storage setting, or none' : 'Required in production';
  for (const key of missing) ctx.addIssue({ code: 'custom', path: [key], message });
}

function refineApiProduction(env: ApiEnvShape, ctx: z.RefinementCtx): void {
  if (env.NODE_ENV !== 'production') return;

  if (!env.SESSION_COOKIE_NAME.startsWith(HOST_COOKIE_PREFIX)) {
    ctx.addIssue({
      code: 'custom',
      path: ['SESSION_COOKIE_NAME'],
      message: `Must start with ${HOST_COOKIE_PREFIX} in production`,
    });
  }
  for (const key of ['CSRF_SECRET', 'TRUST_PROXY'] as const) {
    if (env[key] === undefined) {
      ctx.addIssue({ code: 'custom', path: [key], message: 'Required in production' });
    }
  }
  if (env.ARGON2_MEMORY_KIB < OWASP_ARGON2_MEMORY_KIB) {
    ctx.addIssue({
      code: 'custom',
      path: ['ARGON2_MEMORY_KIB'],
      message: `Must be at least ${String(OWASP_ARGON2_MEMORY_KIB)} in production`,
    });
  }
  if (env.GOOGLE_REDIRECT_URI !== undefined && !isHttps(env.GOOGLE_REDIRECT_URI)) {
    ctx.addIssue({
      code: 'custom',
      path: ['GOOGLE_REDIRECT_URI'],
      message: 'Must use https in production',
    });
  }
}

export const apiEnvSchema = apiEnvObject
  .superRefine(refineUnsubscribeSecret)
  .superRefine(refineSessions)
  .superRefine(refineGoogle)
  .superRefine(refineStorage)
  .superRefine(refineApiProduction)
  .superRefine(refineTokenKeys)
  .superRefine(refineCalendar)
  .superRefine(refineBot)
  .superRefine(refineTracking)
  .superRefine(refineSnippets)
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;

    for (const key of ['API_PUBLIC_URL', 'WEB_PUBLIC_URL'] as const) {
      if (!isHttps(env[key])) {
        ctx.addIssue({ code: 'custom', path: [key], message: 'Must use https in production' });
      }
    }
    if (env.EMBED_PUBLIC_URL !== undefined && !isHttps(env.EMBED_PUBLIC_URL)) {
      ctx.addIssue({
        code: 'custom',
        path: ['EMBED_PUBLIC_URL'],
        message: 'Must use https in production',
      });
    }
    if (!env.CORS_ORIGINS.every(isHttps)) {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ORIGINS'],
        message: 'Every origin must use https in production',
      });
    }
  })
  // A wrong hop count lets clients spoof their IP (too high) or share one bucket (too low),
  // so production must state it; development defaults to the Vite proxy.
  .transform((env) => ({
    ...withSnippetDefault(
      withTrackingDefault(withBotDefaults(withUnsubscribeDefault(withTokenKeyDefaults(env)))),
    ),
    TRUST_PROXY: env.TRUST_PROXY ?? DEFAULT_TRUST_PROXY_HOPS,
  }));

export const workerEnvSchema = baseEnvSchema
  .extend({
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(DEFAULT_WORKER_CONCURRENCY),
    ADMIN_EMAILS: adminEmails,
    SHUTDOWN_TIMEOUT_MS: shutdownTimeoutMs,

    // Mail (Phase 7): the worker stores mail through the engine; apps/mailer delivers it.
    ...emailShape,

    ...tokenKeysShape,
    // Google Calendar (Phase 5): the worker refreshes tokens, so it needs the OAuth client too
    GOOGLE_CLIENT_ID: optional(z.string()),
    GOOGLE_CLIENT_SECRET: optional(z.string()),
    ...calendarShape,

    // Links in booking emails (Phase 6): the same public URLs as the API's
    WEB_PUBLIC_URL: httpUrl.default('http://localhost:5173'),
    API_PUBLIC_URL: httpUrl.default('http://localhost:3100'),

    // Phase 10 M4: browser notifications (Web Push, VAPID).
    ...workerPushShape,

    // Phase 10 M8: open/click tracking (signs the tokens) and email body retention.
    ...trackingShape,
    ...retentionShape,
    // Phase 10 M10: the sending IP; DMARC rows from other sources do not count as our DKIM failing.
    MAILER_PUBLIC_IP: optional(z.ipv4()),
  })
  .superRefine(refineTokenKeys)
  .superRefine(refineWorkerPush)
  .superRefine(refineTracking)
  .superRefine(refineCalendar)
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production') {
      for (const key of ['WEB_PUBLIC_URL', 'API_PUBLIC_URL'] as const) {
        if (!isHttps(env[key])) {
          ctx.addIssue({ code: 'custom', path: [key], message: 'Must use https in production' });
        }
      }
    }
  })
  .superRefine(refineEmail)
  .transform((env) => withTrackingDefault(withEmailDefaults(withTokenKeyDefaults(env))));

/** apps/mailer (Phase 7): outbound delivery and the bounce listener. */
export const mailerEnvSchema = baseEnvSchema
  .extend({
    SHUTDOWN_TIMEOUT_MS: shutdownTimeoutMs,
    ...tokenKeysShape,
    ...emailShape,
    ...mailerShape,
    API_PUBLIC_URL: httpUrl.default('http://localhost:3100'),
  })
  .superRefine(refineTokenKeys)
  .superRefine(refineEmail)
  .superRefine((env, ctx) => {
    if (env.MAIL_DELIVERY_MODE === 'brevo' && env.BREVO_API_KEY === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['BREVO_API_KEY'],
        message: 'Required when MAIL_DELIVERY_MODE is brevo',
      });
    }
    if (env.MAIL_DELIVERY_MODE === 'resend' && env.RESEND_API_KEY === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['RESEND_API_KEY'],
        message: 'Required when MAIL_DELIVERY_MODE is resend',
      });
    }
    if ((env.SMTP_RELAY_USER === undefined) !== (env.SMTP_RELAY_PASS === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMTP_RELAY_PASS'],
        message: 'Set SMTP_RELAY_USER and SMTP_RELAY_PASS together',
      });
    }
    if (env.NODE_ENV !== 'production') return;
    if (env.EMAIL_VERP_SECRET === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_VERP_SECRET'],
        message: 'Required in production',
      });
    }
    if (!isHttps(env.API_PUBLIC_URL)) {
      ctx.addIssue({
        code: 'custom',
        path: ['API_PUBLIC_URL'],
        message: 'Must use https in production',
      });
    }
  })
  .transform((env) => ({
    ...withEmailDefaults(withTokenKeyDefaults(env)),
    EMAIL_VERP_SECRET: env.EMAIL_VERP_SECRET ?? DEV_EMAIL_VERP_SECRET,
  }));

export type BaseEnv = z.infer<typeof baseEnvSchema>;
export type MailerEnv = z.infer<typeof mailerEnvSchema>;
export type ApiEnv = z.infer<typeof apiEnvSchema>;
export type WorkerEnv = z.infer<typeof workerEnvSchema>;

/**
 * Test harness (packages/testing). By default every run starts its own Testcontainers;
 * these optional overrides point at an existing Postgres/Redis instead (no Docker available).
 */
export const testEnvSchema = z.object({
  TEST_DATABASE_URL: postgresUrl.optional(),
  TEST_REDIS_URL: redisUrl.optional(),
});

export type TestEnv = z.infer<typeof testEnvSchema>;
