import { Writable } from 'node:stream';

import { pino } from 'pino';
import { describe, expect, it } from 'vitest';

import { REDACT_PATHS } from '../logger';

/** A logger with the production redaction that writes its JSON lines into `lines`. */
function capture() {
  const lines: string[] = [];
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(chunk.toString());
      done();
    },
  });
  const logger = pino({ redact: { paths: [...REDACT_PATHS], censor: '[redacted]' } }, sink);
  return { logger, lines };
}

describe('logger redaction', () => {
  it.each(['singleUseToken', 'shareSnippetToken', 'pollToken', 'editToken', 'manageToken'])(
    'never writes a %s carried in a logged object',
    (field) => {
      const { logger, lines } = capture();

      logger.info({ body: { name: 'Ann', [field]: 'secret-capability' } }, 'booking');

      expect(lines.join('')).not.toContain('secret-capability');
      expect(lines.join('')).toContain('Ann');
    },
  );
});
