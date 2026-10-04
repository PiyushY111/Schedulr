import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';

import { z } from 'zod';

import { createEmailQueue, createSendEmail, templateRenderer } from '@scheduler/email-engine';
import { createQueue, QueueName } from '@scheduler/jobs';
import type { EmailQueueLike } from '@scheduler/jobs';
import type { MailerEnv } from '@scheduler/shared/env';

import { buildMailerDeps } from '../deps';
import { sendSamples } from '../samples/send-samples';

import { UsageError } from './context';

export const SEND_SAMPLES_USAGE = 'send-samples --to <address>';

const CONNECT_TIMEOUT_MS = 10_000;

/** Queues the full template set to one inbox; the running mailer delivers it. */
export async function sendSamplesCommand(env: MailerEnv, args: string[]): Promise<number> {
  const { values } = parseArgs({ args, options: { to: { type: 'string' } } });
  const to = z.email().safeParse(values.to);
  if (!to.success) throw new UsageError('send-samples needs --to <address>.');

  const deps = buildMailerDeps(env);
  const queue = createQueue(QueueName.EMAIL_DELIVERY, deps.redisProducer);
  try {
    await deps.connect(CONNECT_TIMEOUT_MS);
    const fromEmail = `${env.EMAIL_FROM_LOCAL_PART}@${env.EMAIL_DEFAULT_DOMAIN}`;
    const sendEmail = createSendEmail({
      store: deps.store,
      queue: createEmailQueue(queue as unknown as EmailQueueLike),
      renderer: templateRenderer,
      clock: deps.clock,
      logger: deps.logger,
      sender: { fromEmail, fromName: env.EMAIL_FROM_NAME, domain: env.EMAIL_DEFAULT_DOMAIN },
    });
    const runId = randomUUID().slice(0, 8);
    const results = await sendSamples({
      sendEmail,
      to: to.data,
      runId,
      now: deps.clock.now(),
      fromEmail,
      unsubscribeSecret: env.EMAIL_UNSUBSCRIBE_SECRET,
    });
    for (const { template, messageId, status } of results) {
      process.stdout.write(`${template.padEnd(30)}  ${status.padEnd(10)}  ${messageId}\n`);
    }
    process.stdout.write(
      `\nRun ${runId}: ${String(results.length)} messages queued from ${fromEmail}. ` +
        'Follow delivery in the EmailEvent timeline of each message id.\n',
    );
    return results.every(({ status }) => status === 'QUEUED') ? 0 : 1;
  } finally {
    await queue.close();
    for (const closer of deps.closers()) await closer.close();
  }
}
