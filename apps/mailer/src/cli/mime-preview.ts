/**
 * `pnpm --filter @scheduler/mailer mime:preview <messageId>`: prints the signed raw message
 * exactly as it would be sent now (paste into a DKIM validator, e.g. the mailauth CLI).
 */
import { buildMime } from '@scheduler/email-engine';
import { loadEnv, mailerEnvSchema } from '@scheduler/shared/env';

import { buildMailerDeps } from '../deps';
import { signMessage } from '../dkim/sign';

const messageId = process.argv[2];
if (messageId === undefined) {
  process.stderr.write('Usage: mime:preview <messageId>\n');
  process.exit(2);
}

const env = loadEnv(mailerEnvSchema);
const deps = buildMailerDeps(env);
try {
  const message = await deps.store.loadForDelivery(messageId);
  if (message === null) throw new Error(`No message ${messageId}`);
  const now = deps.clock.now();
  const raw = await buildMime(message, {
    date: now,
    defaultFromName: env.EMAIL_FROM_NAME,
    apiUrl: env.API_PUBLIC_URL,
  });
  const domain = message.fromEmail.slice(message.fromEmail.lastIndexOf('@') + 1);
  const keys = await deps.keys.keysFor(domain);
  if (keys.length === 0) process.stderr.write(`No EmailDomain for ${domain}: printing unsigned.\n`);
  // eslint-disable-next-line no-restricted-syntax -- DKIM t= tag needs a Date
  process.stdout.write(signMessage(raw, keys, new Date(now)));
} finally {
  for (const closer of deps.closers()) await closer.close();
}
