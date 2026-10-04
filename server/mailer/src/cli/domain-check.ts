import { parseArgs } from 'node:util';

import { overallStatus } from '@scheduler/email-engine';

import { formatChecks } from '../domain/format';

import { mailerIdentity, UsageError } from './context';
import type { DomainCliContext } from './context';

export const DOMAIN_CHECK_USAGE = 'domain:check <domain> [--ip <ipv4>] [--host <helo>]';

/** Exit code 1 on any failed row: usable as a deploy smoke test. Warnings still exit 0. */
export async function domainCheck(ctx: DomainCliContext, args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { ip: { type: 'string' }, host: { type: 'string' } },
  });
  const [domain] = positionals;
  if (domain === undefined) throw new UsageError('domain:check needs a domain.');

  const results = await ctx.domains.check(domain, mailerIdentity(ctx.env, values));
  process.stdout.write(`${formatChecks(results)}\n`);
  return overallStatus(results) === 'fail' ? 1 : 0;
}
