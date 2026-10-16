import { z } from 'zod';

import { booleanString, optional, port, positiveInt } from './parsers';

/**
 * Phase 7 email engine settings. The secrets are HMAC keys: EMAIL_UNSUBSCRIBE_SECRET signs the
 * reminder unsubscribe capability (worker signs, API verifies), EMAIL_VERP_SECRET signs bounce
 * addresses (mailer only). Outside production they fall back to fixed dev values.
 */
export const DEV_EMAIL_UNSUBSCRIBE_SECRET = 'dev-only-unsubscribe-secret-never-use-in-production';
export const DEV_EMAIL_VERP_SECRET = 'dev-only-verp-secret-never-use-in-production-000000';

const MIN_SECRET_LENGTH = 32;
const secret = optional(z.string().min(MIN_SECRET_LENGTH));

/** The API verifies unsubscribe tokens; the worker signs them. */
export const unsubscribeShape = { EMAIL_UNSUBSCRIBE_SECRET: secret };

interface UnsubscribeInput {
  NODE_ENV: string;
  EMAIL_UNSUBSCRIBE_SECRET?: string | undefined;
}

export function refineUnsubscribeSecret(env: UnsubscribeInput, ctx: z.RefinementCtx): void {
  if (env.NODE_ENV === 'production' && env.EMAIL_UNSUBSCRIBE_SECRET === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['EMAIL_UNSUBSCRIBE_SECRET'],
      message: 'Required in production',
    });
  }
}

export const withUnsubscribeDefault = <Env extends UnsubscribeInput>(env: Env) => ({
  ...env,
  EMAIL_UNSUBSCRIBE_SECRET: env.EMAIL_UNSUBSCRIBE_SECRET ?? DEV_EMAIL_UNSUBSCRIBE_SECRET,
});

/** Services that create email (worker, mailer): the sender identity plus the unsubscribe key. */
export const emailShape = {
  ...unsubscribeShape,
  /** Default display name of the From header. */
  EMAIL_FROM_NAME: z.string().trim().min(1).max(60).default('Schedulr'),
  /** From domain: must have an EmailDomain row (DKIM d=) in production. */
  EMAIL_DEFAULT_DOMAIN: z.string().trim().toLowerCase().min(1).default('localhost'),
  /** Local part of the From address. */
  EMAIL_FROM_LOCAL_PART: z
    .string()
    .regex(/^[\w.+-]+$/)
    .default('notifications'),
};

interface EmailInput {
  NODE_ENV: string;
  EMAIL_UNSUBSCRIBE_SECRET?: string | undefined;
  EMAIL_DEFAULT_DOMAIN: string;
}

const isLocalDomain = (domain: string) => domain === 'localhost' || domain.endsWith('.localhost');

export function refineEmail(env: EmailInput, ctx: z.RefinementCtx): void {
  if (env.NODE_ENV !== 'production') return;
  if (env.EMAIL_UNSUBSCRIBE_SECRET === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['EMAIL_UNSUBSCRIBE_SECRET'],
      message: 'Required in production',
    });
  }
  if (isLocalDomain(env.EMAIL_DEFAULT_DOMAIN)) {
    ctx.addIssue({
      code: 'custom',
      path: ['EMAIL_DEFAULT_DOMAIN'],
      message: 'Must use a real sender domain in production',
    });
  }
}

export const withEmailDefaults = withUnsubscribeDefault;

const DEFAULT_MAILER_CONCURRENCY = 10;

const ipAddress = z.union([z.ipv4(), z.ipv6()]);
const MIN_CHECK_RESOLVERS = 2;

/** `1.1.1.1, 8.8.8.8` → ['1.1.1.1', '8.8.8.8']; IPs only (node:dns setServers). */
const resolverList = z
  .string()
  .transform((raw) =>
    raw
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part !== ''),
  )
  .pipe(z.array(ipAddress).min(MIN_CHECK_RESOLVERS));

/** Phase 10 M9: the API prints the DNS records the mailer needs (same values as the mailer's). */
export const apiMailerIdentityShape = {
  MAILER_HELO_HOSTNAME: z.string().min(1).default('localhost'),
  MAILER_PUBLIC_IP: optional(z.ipv4()),
};

/** apps/mailer only (outbound delivery M4, inbound bounces M5). */
export const mailerShape = {
  /**
   * `relay`: hand everything to SMTP_RELAY_* (Mailpit in dev/CI). `direct`: to recipient MX.
   * `brevo` / `resend`: an HTTPS email API, for hosts that block outbound SMTP (Render free).
   */
  MAIL_DELIVERY_MODE: z.enum(['direct', 'relay', 'brevo', 'resend']).default('relay'),
  BREVO_API_KEY: optional(z.string().min(1)),
  /** resend.com → API Keys (starts with `re_`); the From domain must be verified in Resend. */
  RESEND_API_KEY: optional(z.string().min(1)),
  SMTP_RELAY_HOST: z.string().min(1).default('localhost'),
  SMTP_RELAY_PORT: port.default(1025),
  SMTP_RELAY_SECURE: booleanString.default(false),
  /** Relay login (e.g. Gmail with an app password). Set both or neither; TLS is then required. */
  SMTP_RELAY_USER: optional(z.string().min(1)),
  SMTP_RELAY_PASS: optional(z.string().min(1)),
  /** EHLO name: must match the PTR of the sending IP (forward-confirmed rDNS). */
  MAILER_HELO_HOSTNAME: z.string().min(1).default('localhost'),
  /** Optional static source IP for outbound connections. */
  MAILER_BIND_ADDRESS: optional(z.union([z.ipv4(), z.ipv6()])),
  /** Public IPv4 receivers see (SPF ip4:, PTR, bounce MX): used by the domain:* CLI (M8). */
  MAILER_PUBLIC_IP: optional(z.ipv4()),
  MAILER_MAX_CONN_PER_HOST: positiveInt.max(10).default(2),
  MAILER_CONCURRENCY: positiveInt.max(100).default(DEFAULT_MAILER_CONCURRENCY),
  MAILER_WARMUP_ENABLED: booleanString.default(true),
  /** Per-minute overrides, e.g. `{"google":20,"microsoft":10}`. */
  MAILER_THROTTLE_JSON: optional(z.string()),
  DKIM_ED25519_ENABLED: booleanString.default(false),
  EMAIL_VERP_SECRET: secret,
  /** Bounce listener (M5): 25 in production, 2525 in dev. */
  MAILER_INBOUND_PORT: port.default(2525),
  /** Off where inbound SMTP cannot reach the host (Render); bounces then come from the provider. */
  MAILER_INBOUND_ENABLED: booleanString.default(true),
  MAILER_TLS_CERT: optional(z.string()),
  MAILER_TLS_KEY: optional(z.string()),
  /**
   * Phase 10 M9: resolvers for the domain checks; a rotated DKIM key activates only once every
   * one of them (at least two) serves it.
   */
  DNS_CHECK_SERVERS: resolverList.default(['1.1.1.1', '8.8.8.8']),
  /** Phase 10 M9 (D9): a non-public resolver for blocklist queries (Spamhaus refuses public ones). */
  DNSBL_RESOLVER: optional(ipAddress),
  /** Phase 10 M9 (D9): Spamhaus Data Query Service key: queries go to `<key>.zen.dq.spamhaus.net`. */
  SPAMHAUS_DQS_KEY: optional(z.string().regex(/^[a-z0-9]{8,64}$/i)),
};
