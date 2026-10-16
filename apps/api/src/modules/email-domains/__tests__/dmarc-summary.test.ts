import { describe, expect, it } from 'vitest';

import { summarizeDmarc } from '../dmarc-summary';

const row = (sourceIp: string, count: number, dkim: string, spf: string) => ({
  sourceIp,
  count,
  dkimResult: dkim,
  spfResult: spf,
});

describe('summarizeDmarc (Phase 10 M10)', () => {
  it('gives pass rates, volume by source and flags spoofing sources', () => {
    const summary = summarizeDmarc(
      [
        row('203.0.113.10', 90, 'pass', 'pass'),
        row('203.0.113.10', 5, 'fail', 'pass'),
        row('203.0.113.10', 5, 'fail', 'fail'),
        row('198.51.100.66', 40, 'fail', 'fail'),
        row('192.0.2.7', 10, 'pass', 'fail'),
      ],
      ['203.0.113.10'],
    );

    expect(summary).toEqual({
      messages: 150,
      dkimPassRate: 100 / 150,
      spfPassRate: 95 / 150,
      oursPassRate: 95 / 100,
      sources: [
        {
          ip: '203.0.113.10',
          messages: 100,
          dkimPass: 90,
          spfPass: 95,
          ours: true,
          spoofing: false,
        },
        { ip: '198.51.100.66', messages: 40, dkimPass: 0, spfPass: 0, ours: false, spoofing: true },
        { ip: '192.0.2.7', messages: 10, dkimPass: 10, spfPass: 0, ours: false, spoofing: false },
      ],
    });
  });

  it('has no rates without data', () => {
    expect(summarizeDmarc([], [])).toEqual({
      messages: 0,
      dkimPassRate: null,
      spfPassRate: null,
      oursPassRate: null,
      sources: [],
    });
  });
});
