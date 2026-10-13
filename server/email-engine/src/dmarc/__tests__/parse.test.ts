import { describe, expect, it } from 'vitest';

import { DmarcReportError } from '../errors';
import { parseDmarcReport } from '../parse';

import { fixture } from './helpers';

describe('parseDmarcReport (Phase 10 M10)', () => {
  it('reads a Google report: metadata, policy and every record', () => {
    const report = parseDmarcReport(fixture('google.xml'));

    expect(report).toEqual({
      orgName: 'google.com',
      reportId: '12345678901234567890',
      domain: 'example.com',
      begin: 1_760_313_600_000,
      end: 1_760_399_999_000,
      policy: { p: 'none', sp: 'none', pct: 100, adkim: 's', aspf: 'r' },
      records: [
        {
          sourceIp: '203.0.113.10',
          count: 42,
          disposition: 'none',
          dkim: 'pass',
          spf: 'pass',
          headerFrom: 'example.com',
        },
        {
          sourceIp: '198.51.100.66',
          count: 3,
          disposition: 'none',
          dkim: 'fail',
          spf: 'fail',
          headerFrom: 'example.com',
        },
      ],
    });
  });

  it('reads Outlook quirks: namespaces, several dkim results, escaped report ids', () => {
    const report = parseDmarcReport(fixture('outlook.xml'));

    expect(report).toMatchObject({
      orgName: 'Outlook.com',
      reportId: 'a1b2c3d4e5f6&7',
      policy: { p: 'quarantine' },
      records: [{ sourceIp: '203.0.113.10', count: 7, dkim: 'pass', spf: 'pass' }],
    });
  });

  it('reads Yahoo quirks: IPv6 sources, missing sp, header_from case', () => {
    const report = parseDmarcReport(fixture('yahoo.xml'));

    expect(report.policy).toEqual({ p: 'none', pct: 100, adkim: 's', aspf: 'r' });
    expect(report.records).toEqual([
      {
        sourceIp: '2001:db8::25',
        count: 1,
        disposition: 'none',
        dkim: 'fail',
        spf: 'pass',
        headerFrom: 'example.com',
      },
    ]);
  });

  it('refuses a DOCTYPE outright (XXE): no entity is expanded, no file read', () => {
    expect(() => parseDmarcReport(fixture('xxe.xml'))).toThrow(DmarcReportError);
    expect(() => parseDmarcReport(fixture('xxe.xml'))).toThrow(/DOCTYPE/);
  });

  it('refuses something that is not an aggregate report', () => {
    for (const xml of [
      '<html><body>hi</body></html>',
      '<feedback><report_metadata><org_name>x</org_name></report_metadata></feedback>',
      'not xml at all <<<',
    ]) {
      expect(() => parseDmarcReport(xml)).toThrow(DmarcReportError);
    }
  });

  it('skips records with an invalid source IP or count, keeping the rest', () => {
    const xml = fixture('google.xml').replace('198.51.100.66', 'not-an-ip');

    expect(parseDmarcReport(xml).records.map((r) => r.sourceIp)).toEqual(['203.0.113.10']);
  });
});
