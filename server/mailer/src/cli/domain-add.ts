import { parseArgs } from 'node:util';

import { formatRecords } from '../domain/format';

import { mailerIdentity, UsageError } from './context';
import type { DomainCliContext } from './context';

export const DOMAIN_ADD_USAGE =
  'domain:add <domain> [--selector s2026a] [--return-path bounce.<domain>] [--ed25519] [--default] [--ip <ipv4>] [--host <helo>]';

/** Generates and stores the DKIM keys, then prints the records to publish. */
export async function domainAdd(ctx: DomainCliContext, args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      selector: { type: 'string' },
      'return-path': { type: 'string' },
      ed25519: { type: 'boolean', default: false },
      default: { type: 'boolean', default: false },
      ip: { type: 'string' },
      host: { type: 'string' },
    },
  });
  const [domain] = positionals;
  if (domain === undefined) throw new UsageError('domain:add needs a domain.');

  const added = await ctx.domains.addDomain({
    domain,
    selector: values.selector,
    returnPathDomain: values['return-path'],
    ed25519: values.ed25519,
    isDefault: values.default || domain.toLowerCase() === ctx.env.EMAIL_DEFAULT_DOMAIN,
  });
  process.stdout.write(
    `Added ${added.domain}: DKIM selector ${added.dkimSelector}` +
      `${added.ed25519Selector === null ? '' : ` (+ ed25519 ${added.ed25519Selector})`}, ` +
      `return path ${added.returnPathDomain}. Warm-up starts now.\n\n`,
  );
  try {
    const identity = mailerIdentity(ctx.env, values);
    process.stdout.write(
      `${formatRecords(await ctx.domains.recordsFor(added.domain, identity))}\n`,
    );
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    process.stdout.write(`${error.message}\nThen run: domain:records ${added.domain}\n`);
  }
  return 0;
}
