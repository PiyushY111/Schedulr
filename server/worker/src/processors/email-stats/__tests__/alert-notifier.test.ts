import { describe, expect, it, vi } from 'vitest';


import { createAlertNotifier } from '../alert-notifier';

const OWNER = '11111111-1111-4111-8111-111111111111';
const alert = {
  id: 'a1',
  key: 'bounce_rate',
  severity: 'CRITICAL' as const,
  detail: { sent: 40, hardBounces: 5, rate: 0.125 },
};

function setup(pushEnabled = true) {
  const sendEmail = vi.fn(() =>
    Promise.resolve({ messageId: 'm1', status: 'QUEUED' as const, deduped: false }),
  );
  const enqueuePush = vi.fn(() => Promise.resolve());
  const notify = createAlertNotifier({
    owners: () => Promise.resolve([{ id: OWNER, email: 'asha@example.com', name: 'Asha Rao' }]),
    sendEmail: sendEmail,
    enqueuePush,
    pushEnabled,
    webUrl: 'https://scheduler.example.com',
  });
  return { notify, sendEmail, enqueuePush };
}

describe('alert notifier (Phase 10 M7)', () => {
  it('emails the owner (ALERT mail, once per alert and severity) and pushes', async () => {
    const { notify, sendEmail, enqueuePush } = setup();

    await notify(alert);

    expect(sendEmail).toHaveBeenCalledWith({
      template: 'alert.delivery',
      category: 'ALERT',
      to: { email: 'asha@example.com', name: 'Asha Rao' },
      dedupeKey: 'alert:a1:CRITICAL',
      data: {
        title: 'Bounce rate is high',
        summary: '5 of 40 emails (12.5%) hard-bounced in the last 24 hours.',
        severity: 'CRITICAL',
        overviewUrl: 'https://scheduler.example.com/app/email',
      },
    });
    expect(enqueuePush).toHaveBeenCalledWith({
      userId: OWNER,
      kind: 'alert',
      alert: {
        key: 'bounce_rate',
        title: 'Bounce rate is high',
        body: '5 of 40 emails (12.5%) hard-bounced in the last 24 hours.',
      },
    });
  });

  it('only emails when browser push is not set up', async () => {
    const { notify, enqueuePush, sendEmail } = setup(false);

    await notify(alert);

    expect(sendEmail).toHaveBeenCalled();
    expect(enqueuePush).not.toHaveBeenCalled();
  });
});
