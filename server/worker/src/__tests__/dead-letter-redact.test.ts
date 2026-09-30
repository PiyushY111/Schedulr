import { describe, expect, it } from 'vitest';

import { redactJobData } from '../dead-letter';

describe('redactJobData', () => {
  it('removes token links from email payloads', () => {
    expect(
      redactJobData({
        kind: 'verify-email',
        to: 'a@b.co',
        data: { name: 'A', link: 'http://x/t' },
      }),
    ).toEqual({ kind: 'verify-email', to: 'a@b.co', data: { name: 'A', link: '[redacted]' } });
  });

  it.each([{}, { data: { name: 'A' } }, null, 'text', { data: 'x' }])(
    'leaves %j untouched',
    (data) => {
      expect(redactJobData(data)).toEqual(data);
    },
  );
});
