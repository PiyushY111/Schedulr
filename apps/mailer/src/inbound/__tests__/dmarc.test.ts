import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

import { describe, expect, it, vi } from 'vitest';

import { classifyRecipient } from '../addresses';
import { createDmarcIngest } from '../dmarc';

const XML = readFileSync(
  new URL(
    '../../../../../packages/email-engine/src/dmarc/__tests__/fixtures/google.xml',
    import.meta.url,
  ),
  'utf8',
);

const email = (attachment: Buffer) =>
  [
    'From: noreply-dmarc-support@google.com',
    'To: dmarc@bounce.example.com',
    'MIME-Version: 1.0',
    'Content-Type: application/gzip; name="r.xml.gz"',
    'Content-Transfer-Encoding: base64',
    '',
    attachment.toString('base64'),
    '',
  ].join('\r\n');

function setup({ ours = true, fresh = true } = {}) {
  const repository = {
    isSendingDomain: vi.fn(() => Promise.resolve(ours)),
    saveDmarcReport: vi.fn(() => Promise.resolve(fresh)),
  };
  const logger = { info: vi.fn(), warn: vi.fn() };
  return { ingest: createDmarcIngest({ repository, logger }), repository, logger };
}

describe('DMARC report intake (Phase 10 M10)', () => {
  it('accepts dmarc@ and tlsrpt@ only at our return-path domains', () => {
    const domains = new Set(['bounce.example.com']);

    expect(classifyRecipient('DMARC@bounce.example.com', domains, 'x')).toEqual({ kind: 'dmarc' });
    expect(classifyRecipient('tlsrpt@bounce.example.com', domains, 'x')).toEqual({
      kind: 'tls-rpt',
    });
    expect(classifyRecipient('dmarc@example.com', domains, 'x')).toEqual({ kind: 'unknown' });
  });

  it('stores a report for one of our domains', async () => {
    const { ingest, repository } = setup();

    const outcome = await ingest(email(gzipSync(Buffer.from(XML))));

    expect(outcome).toEqual({
      action: 'dmarc_stored',
      orgName: 'google.com',
      reportId: '12345678901234567890',
      records: 2,
    });
    expect(repository.saveDmarcReport).toHaveBeenCalledWith(
      expect.objectContaining({ domain: 'example.com', orgName: 'google.com' }),
    );
  });

  it('treats a report already stored as a no-op', async () => {
    const { ingest } = setup({ fresh: false });

    expect(await ingest(email(gzipSync(Buffer.from(XML))))).toMatchObject({
      action: 'dmarc_duplicate',
    });
  });

  it('ignores reports about domains we do not send for', async () => {
    const { ingest, repository } = setup({ ours: false });

    expect(await ingest(email(gzipSync(Buffer.from(XML))))).toEqual({
      action: 'dmarc_ignored',
      reason: 'not our domain: example.com',
    });
    expect(repository.saveDmarcReport).not.toHaveBeenCalled();
  });

  it('rejects (and logs) a bomb or a broken report without throwing', async () => {
    const { ingest, logger } = setup();
    const bomb = gzipSync(Buffer.alloc(5 * 1024 * 1024, 0x20));

    expect(await ingest(email(bomb))).toMatchObject({
      action: 'dmarc_rejected',
      reason: expect.stringMatching(/ratio/) as string,
    });
    expect(logger.warn).toHaveBeenCalled();
  });
});
