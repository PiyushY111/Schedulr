import { describe, expect, it, vi } from 'vitest';

import { MAILER_QUEUE_NAMES, QueueName, WORKER_QUEUE_NAMES } from '../names';
import { JobPayloadError, parseJobPayload } from '../payloads';
import { domainCheckJobId, enqueueDomainCheck } from '../producers/email-domain';

const DOMAIN = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';

describe('email-domain jobs (Phase 10 M9)', () => {
  it('live on a queue only the mailer consumes', () => {
    expect(MAILER_QUEUE_NAMES).toContain('email-domain');
    expect(WORKER_QUEUE_NAMES).not.toContain('email-domain');
  });

  it('domain-check takes an optional domain id; blocklist-check takes nothing', () => {
    expect(parseJobPayload(QueueName.EMAIL_DOMAIN, 'domain-check', {})).toEqual({});
    expect(parseJobPayload(QueueName.EMAIL_DOMAIN, 'domain-check', { domainId: DOMAIN })).toEqual({
      domainId: DOMAIN,
    });
    expect(parseJobPayload(QueueName.EMAIL_DOMAIN, 'blocklist-check', {})).toEqual({});
    expect(() =>
      parseJobPayload(QueueName.EMAIL_DOMAIN, 'domain-check', { domainId: 'x' }),
    ).toThrow(JobPayloadError);
  });

  it('queues one on-demand check per domain at a time', async () => {
    const add = vi.fn().mockResolvedValue({ id: domainCheckJobId(DOMAIN) });

    await enqueueDomainCheck({ name: QueueName.EMAIL_DOMAIN, add }, DOMAIN);

    expect(domainCheckJobId(DOMAIN)).toBe(`domain-check_${DOMAIN}`);
    expect(add).toHaveBeenCalledWith(
      'domain-check',
      { domainId: DOMAIN },
      expect.objectContaining({ jobId: `domain-check_${DOMAIN}`, removeOnComplete: true }),
    );
  });
});
