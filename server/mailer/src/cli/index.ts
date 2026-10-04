/**
 * `pnpm --filter @scheduler/mailer cli <command>`: sending-domain setup (Phase 7 M8) and the
 * deliverability sample set (M9). See docs/runbooks/email-domain.md.
 */
import { EnvValidationError, loadEnv, mailerEnvSchema } from '@scheduler/shared/env';

import { DomainExistsError, DomainInputError, DomainNotFoundError } from '../domain/domain-service';

import { createDomainCliContext, UsageError } from './context';
import type { DomainCliContext } from './context';
import { DOMAIN_ADD_USAGE, domainAdd } from './domain-add';
import { DOMAIN_CHECK_USAGE, domainCheck } from './domain-check';
import { DOMAIN_RECORDS_USAGE, domainRecords } from './domain-records';
import { SEND_SAMPLES_USAGE, sendSamplesCommand } from './send-samples';

const USAGE = [
  'Usage: pnpm --filter @scheduler/mailer cli <command>',
  ...[DOMAIN_ADD_USAGE, DOMAIN_RECORDS_USAGE, DOMAIN_CHECK_USAGE, SEND_SAMPLES_USAGE].map(
    (line) => `  ${line}`,
  ),
].join('\n');

const DOMAIN_COMMANDS: Record<string, (ctx: DomainCliContext, args: string[]) => Promise<number>> =
  { 'domain:add': domainAdd, 'domain:records': domainRecords, 'domain:check': domainCheck };

/** Errors the operator can act on: message only, no stack. */
const isExpected = (error: unknown): error is Error =>
  error instanceof UsageError ||
  error instanceof DomainExistsError ||
  error instanceof DomainNotFoundError ||
  error instanceof DomainInputError ||
  error instanceof EnvValidationError ||
  (error instanceof TypeError &&
    'code' in error &&
    String(error.code).startsWith('ERR_PARSE_ARGS'));

async function main(argv: string[]): Promise<number> {
  const [command, ...args] = argv;
  if (command === 'send-samples') return sendSamplesCommand(loadEnv(mailerEnvSchema), args);
  const run = command === undefined ? undefined : DOMAIN_COMMANDS[command];
  if (run === undefined) throw new UsageError(`Unknown command: ${command ?? '(none)'}`);
  const ctx = createDomainCliContext(loadEnv(mailerEnvSchema));
  try {
    return await run(ctx, args);
  } finally {
    await ctx.close();
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (!isExpected(error)) throw error;
  process.stderr.write(`${error.message}\n`);
  if (error instanceof UsageError || error instanceof TypeError)
    process.stderr.write(`\n${USAGE}\n`);
  process.exitCode = error instanceof UsageError || error instanceof TypeError ? 2 : 1;
}
