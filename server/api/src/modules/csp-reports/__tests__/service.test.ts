import { describe, expect, it, vi } from 'vitest';

import { createCspReportService, sanitizeUrl } from '../service';

const TOKEN = 'Zm9vYmFyYmF6cXV4cXV1eGNvcmdlZ3JhdWx0';

function setup(sample = () => 0) {
  const warn = vi.fn();
  const service = createCspReportService({ logger: { warn }, sampleRate: 0.5, random: sample });
  return { service, warn };
}

const legacy = {
  'csp-report': {
    'document-uri': `https://app.example.com/manage/${TOKEN}?token=${TOKEN}#x`,
    referrer: 'https://mail.example.org/inbox?id=123',
    'violated-directive': "script-src-elem 'nonce-abc' 'strict-dynamic'",
    'effective-directive': 'script-src-elem',
    'original-policy': "default-src 'self'; script-src 'nonce-abc'",
    disposition: 'enforce',
    'blocked-uri': 'inline',
    'line-number': 12,
    'column-number': 3,
    'source-file': 'https://app.example.com/assets/index-abc.js?v=1',
    'script-sample': 'alert(document.cookie)',
    'status-code': 200,
  },
};

const reportingApi = [
  {
    type: 'csp-violation',
    age: 10,
    url: 'https://app.example.com/acme/intro',
    body: {
      documentURL: 'https://app.example.com/acme/intro?name=Ann&email=ann@example.com',
      blockedURL: 'https://evil.example.net/x.js?q=1',
      effectiveDirective: 'script-src-elem',
      disposition: 'report',
      sample: 'secret',
      lineNumber: 1,
    },
  },
  { type: 'deprecation', body: { id: 'x' } },
];

describe('sanitizeUrl', () => {
  it('keeps origin and path, drops query and fragment', () => {
    expect(sanitizeUrl('https://a.example.com/p/q?token=x#y')).toBe('https://a.example.com/p/q');
  });

  it('redacts token-like path segments', () => {
    expect(sanitizeUrl(`https://a.example.com/manage/${TOKEN}`)).toBe(
      'https://a.example.com/manage/[redacted]',
    );
  });

  it('passes keywords through (inline, eval)', () => {
    expect(sanitizeUrl('inline')).toBe('inline');
  });

  it('truncates long values', () => {
    expect(sanitizeUrl('x'.repeat(500))).toHaveLength(200);
  });
});

describe('cspReportService.record', () => {
  it('logs a legacy report without query strings, tokens, samples or the policy', () => {
    const { service, warn } = setup();

    service.record(legacy);

    expect(warn).toHaveBeenCalledOnce();
    const [fields] = warn.mock.calls[0] ?? [];
    expect(fields).toEqual({
      cspViolation: {
        documentUrl: 'https://app.example.com/manage/[redacted]',
        blockedUrl: 'inline',
        directive: 'script-src-elem',
        disposition: 'enforce',
        sourceFile: 'https://app.example.com/assets/index-abc.js',
        line: 12,
        column: 3,
      },
    });
    expect(JSON.stringify(warn.mock.calls)).not.toContain(TOKEN);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('document.cookie');
  });

  it('logs each csp-violation of a Reporting API batch and ignores other types', () => {
    const { service, warn } = setup();

    service.record(reportingApi);

    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]?.[0]).toMatchObject({
      cspViolation: {
        documentUrl: 'https://app.example.com/acme/intro',
        blockedUrl: 'https://evil.example.net/x.js',
        directive: 'script-src-elem',
        disposition: 'report',
      },
    });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('ann@example.com');
  });

  it('logs at most 10 violations from one batch', () => {
    const { service, warn } = setup();
    const batch = Array.from({ length: 50 }, () => reportingApi[0]);

    service.record(batch);

    expect(warn).toHaveBeenCalledTimes(10);
  });

  it('samples: skips a report when the draw is above the rate', () => {
    const { service, warn } = setup(() => 0.9);

    service.record(legacy);

    expect(warn).not.toHaveBeenCalled();
  });

  it('ignores bodies that are not reports', () => {
    const { service, warn } = setup();

    service.record({ hello: 'world' });
    service.record('nope');

    expect(warn).not.toHaveBeenCalled();
  });
});
