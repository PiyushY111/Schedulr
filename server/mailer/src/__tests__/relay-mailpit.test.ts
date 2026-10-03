import { GenericContainer, Wait } from 'testcontainers';
import type { StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createSmtpPool } from '../outbound/smtp-pool';
import { createRelayTransport } from '../outbound/transport';

// Same image as infra/compose/docker-compose.dev.yml.
const MAILPIT_IMAGE = 'axllent/mailpit:v1.31';
const SMTP_PORT = 1025;
const API_PORT = 8025;

let mailpit: StartedTestContainer;

beforeAll(async () => {
  mailpit = await new GenericContainer(MAILPIT_IMAGE)
    .withExposedPorts(SMTP_PORT, API_PORT)
    .withWaitStrategy(Wait.forHttp('/readyz', API_PORT))
    .start();
}, 120_000);

afterAll(async () => {
  await mailpit.stop();
});

describe('relay mode', () => {
  it('hands the message to Mailpit, where it arrives intact', async () => {
    const pool = createSmtpPool({ maxPerHost: 1 });
    const relay = createRelayTransport({
      pool,
      host: mailpit.getHost(),
      port: mailpit.getMappedPort(SMTP_PORT),
      secure: false,
      heloName: 'localhost',
    });
    const raw = Buffer.from(
      'From: Scheduler <notifications@example.com>\r\nTo: sam@example.org\r\nSubject: Relay check\r\nMessage-ID: <relay-1@example.com>\r\n\r\nHello from the mailer\r\n',
    );

    const result = await relay.deliver({
      envelopeFrom: 'b+x-y@bounce.example.com',
      recipient: 'sam@example.org',
      raw,
    });
    pool.close();

    expect(result).toMatchObject({ kind: 'attempt', result: { type: 'reply', code: 250 } });
    const api = `http://${mailpit.getHost()}:${String(mailpit.getMappedPort(API_PORT))}/api/v1`;
    const list = (await (await fetch(`${api}/messages`)).json()) as {
      messages: { ID: string; Subject: string }[];
    };
    expect(list.messages).toMatchObject([{ Subject: 'Relay check' }]);
    const detail = (await (await fetch(`${api}/message/${list.messages[0]?.ID ?? ''}`)).json()) as {
      ReturnPath: string;
      MessageID: string;
    };
    expect(detail).toMatchObject({
      ReturnPath: 'b+x-y@bounce.example.com',
      MessageID: 'relay-1@example.com',
    });
  });
});
