import { describe, expect, it } from 'vitest';

import { classifyAttempt, enhancedStatus } from '../classify';

describe('classifyAttempt', () => {
  it.each([
    [250, '250 2.0.0 OK queued as ABC', 'sent'],
    [421, '421 4.7.0 Try again later', 'deferred'],
    [450, '450 4.2.1 Mailbox busy', 'deferred'],
    [451, '451 4.7.1 Greylisted, please retry', 'deferred'],
    [452, '452 4.3.1 Insufficient system storage', 'deferred'],
  ])('%i → %s', (code, response, kind) => {
    expect(classifyAttempt({ type: 'reply', code, response }).kind).toBe(kind);
  });

  it.each([
    ['550 5.1.1 User unknown', 'hard', '5.1.1'],
    ['550 5.1.2 Bad destination system', 'hard', '5.1.2'],
    ['550 5.1.10 Recipient address rejected: null MX', 'hard', '5.1.10'],
    ['550 5.2.1 Mailbox disabled', 'hard', '5.2.1'],
    ['552 5.2.2 Mailbox full', 'soft', '5.2.2'],
    ['550 5.7.1 Message rejected as spam', 'policy', '5.7.1'],
    ['554 5.7.26 Unauthenticated email is not accepted', 'policy', '5.7.26'],
    ['550 Requested action not taken', 'hard', null],
  ])('5xx %s → %s bounce', (response, bounce, enhanced) => {
    expect(
      classifyAttempt({ type: 'reply', code: Number(response.slice(0, 3)), response }),
    ).toEqual({
      kind: 'bounced',
      bounce,
      response,
      enhanced,
    });
  });

  it.each(['connection', 'timeout', 'tls'] as const)('no reply (%s) → deferred', (type) => {
    expect(classifyAttempt({ type, response: 'ECONNRESET' })).toEqual({
      kind: 'deferred',
      response: 'ECONNRESET',
      reason: type,
    });
  });

  it('treats a nonsense code as temporary', () => {
    expect(classifyAttempt({ type: 'reply', code: 999, response: '999 ?' }).kind).toBe('deferred');
  });

  it('finds the enhanced status anywhere in the text', () => {
    expect(
      enhancedStatus('550-5.1.1 The email account that you tried to reach does not exist'),
    ).toBe('5.1.1');
    expect(enhancedStatus('550 nope')).toBeNull();
  });
});
