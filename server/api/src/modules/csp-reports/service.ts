import { z } from 'zod';

const MAX_FIELD_LENGTH = 200;
/** One request logs at most this many violations (a 10 KB batch could hold hundreds). */
const MAX_VIOLATIONS_PER_REPORT = 10;
/** Path segments this long made of token characters are capabilities (manage links etc.). */
const TOKEN_SEGMENT = /^[A-Za-z0-9_-]{20,}$/;
const REDACTED = '[redacted]';

/**
 * A report URL reduced to origin + path, with token-like segments redacted: documents can be
 * manage pages (`/manage/<token>`) and queries carry prefill (names, emails) or reset tokens.
 * Non-URL values (`inline`, `eval`, `data`) pass through. Always at most 200 characters.
 */
export function sanitizeUrl(value: string): string {
  let result = value;
  try {
    const url = new URL(value);
    const path = url.pathname
      .split('/')
      .map((segment) => (TOKEN_SEGMENT.test(segment) ? REDACTED : segment))
      .join('/');
    result = url.origin === 'null' ? url.protocol : `${url.origin}${path}`;
  } catch {
    // Not a URL: a CSP keyword such as `inline` or `eval`.
  }
  return result.slice(0, MAX_FIELD_LENGTH);
}

const text = z.string().optional().catch(undefined);
const count = z.number().int().nonnegative().optional().catch(undefined);

/** `Content-Type: application/csp-report` (report-uri). */
const legacySchema = z.object({
  'csp-report': z.object({
    'document-uri': text,
    'blocked-uri': text,
    'effective-directive': text,
    'violated-directive': text,
    disposition: text,
    'source-file': text,
    'line-number': count,
    'column-number': count,
  }),
});

/** `Content-Type: application/reports+json` (report-to): a batch of mixed report types. */
const reportingApiSchema = z.array(
  z.object({
    type: z.string(),
    body: z
      .object({
        documentURL: text,
        blockedURL: text,
        effectiveDirective: text,
        disposition: text,
        sourceFile: text,
        lineNumber: count,
        columnNumber: count,
      })
      .optional()
      .catch(undefined),
  }),
);

export interface CspViolation {
  documentUrl?: string;
  blockedUrl?: string;
  directive?: string;
  disposition?: string;
  sourceFile?: string;
  line?: number;
  column?: number;
}

const clean = (value: string | undefined) => (value === undefined ? undefined : sanitizeUrl(value));

/** Drops undefined fields so log lines stay compact. */
const compact = (violation: { [Key in keyof CspViolation]-?: CspViolation[Key] | undefined }) =>
  Object.fromEntries(
    Object.entries(violation).filter(([, value]) => value !== undefined),
  ) as CspViolation;

/** Both wire formats → violations. Samples and the full policy are deliberately not kept. */
function violationsOf(body: unknown): CspViolation[] {
  const legacy = legacySchema.safeParse(body);
  if (legacy.success) {
    const report = legacy.data['csp-report'];
    return [
      compact({
        documentUrl: clean(report['document-uri']),
        blockedUrl: clean(report['blocked-uri']),
        directive: clean(report['effective-directive'] ?? report['violated-directive']),
        disposition: clean(report.disposition),
        sourceFile: clean(report['source-file']),
        line: report['line-number'],
        column: report['column-number'],
      }),
    ];
  }
  const batch = reportingApiSchema.safeParse(body);
  if (!batch.success) return [];
  return batch.data
    .filter((report) => report.type === 'csp-violation' && report.body !== undefined)
    .map(({ body: report }) =>
      compact({
        documentUrl: clean(report?.documentURL),
        blockedUrl: clean(report?.blockedURL),
        directive: clean(report?.effectiveDirective),
        disposition: clean(report?.disposition),
        sourceFile: clean(report?.sourceFile),
        line: report?.lineNumber,
        column: report?.columnNumber,
      }),
    );
}

export interface CspReportServiceDeps {
  logger: { warn(fields: object, message: string): void };
  /** Fraction of reports logged (0–1): a broken deploy can make every page view report. */
  sampleRate: number;
  random?: () => number;
}

export function createCspReportService({
  logger,
  sampleRate,
  random = Math.random,
}: CspReportServiceDeps) {
  return {
    /** Logs a sampled, sanitized line per violation; anything unrecognised is ignored. */
    record(body: unknown): void {
      for (const violation of violationsOf(body).slice(0, MAX_VIOLATIONS_PER_REPORT)) {
        if (random() >= sampleRate) continue;
        logger.warn({ cspViolation: violation }, 'CSP violation');
      }
    },
  };
}

export type CspReportService = ReturnType<typeof createCspReportService>;
