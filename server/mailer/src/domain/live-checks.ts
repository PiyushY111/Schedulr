import { dkimVerify, spf } from 'mailauth';
import type { DNSResolver } from 'mailauth';

import type { CheckResult, DnsResolve, SpfEvaluator } from '@scheduler/email-engine';

import { signMessage } from '../dkim/sign';
import type { DkimKey } from '../dkim/sign';

/** node:dns `resolve` already answers in the shape mailauth expects. */
const asMailauthResolver = (resolve: DnsResolve): DNSResolver => resolve as unknown as DNSResolver;

/** Full RFC 7208 evaluation (include:, redirect=, lookup limits) by mailauth. */
export function createSpfEvaluator(resolve: DnsResolve): SpfEvaluator {
  return async ({ domain, ip, helo }) => {
    const result = await spf({
      sender: `postmaster@${domain}`,
      ip,
      helo,
      mta: helo,
      resolver: asMailauthResolver(resolve),
    });
    return result.status.result;
  };
}

function probeMessage(domain: string, now: number): Buffer {
  // eslint-disable-next-line no-restricted-syntax -- RFC 5322 Date header needs a Date
  const date = new Date(now).toUTCString();
  return Buffer.from(
    [
      `From: postmaster@${domain}`,
      `To: postmaster@${domain}`,
      'Subject: DKIM self-test',
      `Date: ${date}`,
      `Message-ID: <dkim-self-test-${String(now)}@${domain}>`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Signed by the mailer and verified against live DNS by domain:check.',
      '',
    ].join('\r\n'),
  );
}

/**
 * Signs a probe with the stored keys exactly as outbound mail is signed, then verifies it with
 * mailauth against DNS: proves key, selector and record belong together end to end.
 */
export async function dkimSelfTest(input: {
  keys: readonly DkimKey[];
  resolve: DnsResolve;
  now: number;
}): Promise<CheckResult> {
  const [first] = input.keys;
  if (first === undefined) return { check: 'self-test', status: 'fail', detail: 'no signing key' };
  // eslint-disable-next-line no-restricted-syntax -- DKIM t= tag and verify time need a Date
  const at = new Date(input.now);
  const signed = signMessage(probeMessage(first.domain, input.now), input.keys, at);
  const { results } = await dkimVerify(signed, {
    resolver: asMailauthResolver(input.resolve),
    curTime: at,
  });
  const failed = results.filter((item) => item.status.result !== 'pass');
  if (failed.length > 0 || results.length !== input.keys.length) {
    const detail = failed
      .map(
        (item) => `s=${item.selector ?? '?'}: ${item.status.result} ${item.status.comment ?? ''}`,
      )
      .join('; ');
    return { check: 'self-test', status: 'fail', detail: detail.trim() || 'no signature verified' };
  }
  return {
    check: 'self-test',
    status: 'pass',
    detail: `signed probe verified (${input.keys.map((key) => `s=${key.selector}`).join(', ')})`,
  };
}
