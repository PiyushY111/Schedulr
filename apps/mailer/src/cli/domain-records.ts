import { parseArgs } from 'node:util';

import type { DmarcPolicy } from '@scheduler/email-engine';

import { formatRecords } from '../domain/format';

import { mailerIdentity, UsageError } from './context';
import type { DomainCliContext } from './context';

export const DOMAIN_RECORDS_USAGE =
  'domain:records <domain> [--ip <ipv4>] [--host <helo>] [--dmarc-rua <mailbox>] [--dmarc-policy none|quarantine|reject]';

const POLICIES: readonly DmarcPolicy[] = ['none', 'quarantine', 'reject'];
const isPolicy = (value: string): value is DmarcPolicy =>
  (POLICIES as readonly string[]).includes(value);

export async function domainRecords(ctx: DomainCliContext, args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      ip: { type: 'string' },
      host: { type: 'string' },
      'dmarc-rua': { type: 'string' },
      'dmarc-policy': { type: 'string' },
    },
  });
  const [domain] = positionals;
  if (domain === undefined) throw new UsageError('domain:records needs a domain.');
  const policy = values['dmarc-policy'];
  if (policy !== undefined && !isPolicy(policy)) {
    throw new UsageError(`--dmarc-policy must be one of ${POLICIES.join(', ')}.`);
  }

  const records = await ctx.domains.recordsFor(domain, {
    ...mailerIdentity(ctx.env, values),
    dmarcRua: values['dmarc-rua'],
    dmarcPolicy: policy,
  });
  process.stdout.write(`${formatRecords(records)}\n`);
  return 0;
}
