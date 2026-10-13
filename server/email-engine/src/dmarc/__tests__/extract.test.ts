import { gzipSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { DmarcReportError } from '../errors';
import { DMARC_LIMITS, extractDmarcXml } from '../extract';
import { readZipXml } from '../zip';

import { fixture, reportEmail, zipOf } from './helpers';

const XML = fixture('google.xml');

describe('readZipXml', () => {
  it('returns the first .xml entry, deflated or stored', () => {
    expect(
      readZipXml(
        zipOf([
          { name: 'readme.txt', content: 'x' },
          { name: 'r.xml', content: XML },
        ]),
        DMARC_LIMITS,
      ),
    ).toBe(XML);
    expect(readZipXml(zipOf([{ name: 'r.XML', content: XML, store: true }]), DMARC_LIMITS)).toBe(
      XML,
    );
  });

  it('refuses path traversal names', () => {
    for (const name of ['../evil.xml', 'a/../../evil.xml', '/etc/evil.xml', 'a\\..\\evil.xml']) {
      expect(() => readZipXml(zipOf([{ name, content: XML }]), DMARC_LIMITS)).toThrow(/unsafe/);
    }
  });

  it('refuses a zip bomb by size and by ratio, without inflating it all', () => {
    const bomb = zipOf([{ name: 'bomb.xml', content: Buffer.alloc(5 * 1024 * 1024, 0x20) }]);

    expect(() => readZipXml(bomb, DMARC_LIMITS)).toThrow(/ratio/);
    expect(() => readZipXml(bomb, { maxBytes: 1024, maxRatio: 1_000_000 })).toThrow(/larger than/);
  });

  it('refuses something that is not a zip, or a zip without xml', () => {
    expect(() => readZipXml(Buffer.from('nope'), DMARC_LIMITS)).toThrow(DmarcReportError);
    expect(() => readZipXml(zipOf([{ name: 'a.txt', content: 'x' }]), DMARC_LIMITS)).toThrow(
      /no .xml/,
    );
  });
});

describe('extractDmarcXml', () => {
  it('finds a zip attachment (Google)', () => {
    const raw = reportEmail(
      zipOf([{ name: 'google.com!example.com!1!2.xml', content: XML }]),
      'application/zip',
      'google.com!example.com!1!2.zip',
    );

    expect(extractDmarcXml(raw)).toEqual({ xml: XML, format: 'zip' });
  });

  it('finds a gzip attachment (Outlook), also when sent as octet-stream', () => {
    const gz = gzipSync(Buffer.from(XML));

    expect(extractDmarcXml(reportEmail(gz, 'application/gzip', 'r.xml.gz'))).toEqual({
      xml: XML,
      format: 'gzip',
    });
    expect(extractDmarcXml(reportEmail(gz, 'application/octet-stream', 'r.xml.gz'))).toEqual({
      xml: XML,
      format: 'gzip',
    });
  });

  it('finds a plain xml attachment', () => {
    expect(extractDmarcXml(reportEmail(Buffer.from(XML), 'text/xml', 'r.xml'))).toEqual({
      xml: XML,
      format: 'xml',
    });
  });

  it('refuses a gzip bomb', () => {
    const bomb = gzipSync(Buffer.alloc(5 * 1024 * 1024, 0x20));

    expect(() => extractDmarcXml(reportEmail(bomb, 'application/gzip', 'r.xml.gz'))).toThrow(
      /ratio/,
    );
  });

  it('refuses an email without a report attachment', () => {
    const raw = 'From: a@b.c\r\nContent-Type: text/plain\r\n\r\nhello\r\n';

    expect(() => extractDmarcXml(raw)).toThrow(/no report attachment/);
  });
});
