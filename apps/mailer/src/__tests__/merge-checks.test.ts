import { describe, expect, it } from 'vitest';

import { mergeChecks } from '../repository';

const pass = { status: 'pass', detail: '' };
const fail = { status: 'fail', detail: '' };

describe('mergeChecks (Phase 10 M9)', () => {
  const existing = { spf: fail, 'mta-sts': pass, 'blocklist:zen.spamhaus.org': fail };

  it('a DNS run replaces DNS rows and keeps the blocklist rows', () => {
    expect(mergeChecks(existing, { spf: pass }, 'dns')).toEqual({
      'blocklist:zen.spamhaus.org': fail,
      spf: pass,
    });
  });

  it('a blocklist run replaces blocklist rows and keeps the DNS rows', () => {
    expect(mergeChecks(existing, { 'blocklist:bl.spamcop.net': pass }, 'blocklist')).toEqual({
      spf: fail,
      'mta-sts': pass,
      'blocklist:bl.spamcop.net': pass,
    });
  });

  it('starts from nothing when the stored value is not an object', () => {
    for (const junk of [null, 'x', [], 3]) {
      expect(mergeChecks(junk, { spf: pass }, 'dns')).toEqual({ spf: pass });
    }
  });
});
