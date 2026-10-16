import { describe, expect, it, vi } from 'vitest';

import { ValidationError } from '../../../lib/errors';
import type { TurnstileResult } from '../../../lib/turnstile';
import { createBotGuard, disabledBotGuard, MAX_FORM_AGE_MS, MIN_FILL_MS } from '../bot-guard';

const SECRET = 's'.repeat(32);
const T0 = 1_760_000_000_000;

function setup({
  turnstile = { ok: true },
  withTurnstile = true,
}: { turnstile?: TurnstileResult; withTurnstile?: boolean } = {}) {
  let now = T0;
  const verify = vi.fn(() => Promise.resolve(turnstile));
  const logger = { info: vi.fn(), warn: vi.fn() };
  const guard = createBotGuard({
    secret: SECRET,
    turnstile: withTurnstile ? { siteKey: 'site-key', verify } : null,
    clock: { now: () => now },
    logger,
  });
  const advance = (ms: number) => {
    now += ms;
  };
  return { guard, verify, logger, advance };
}

const target = { username: 'ann', slug: 'intro', ip: '203.0.113.9' };

async function rejection(promise: Promise<void>): Promise<ValidationError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ValidationError) return error;
    throw error;
  }
  throw new Error('expected a rejection');
}

describe('bot guard', () => {
  it('hands out the site key and a signed form token', () => {
    const { guard } = setup();

    const challenge = guard.challengeFor('ann', 'intro');

    expect(challenge?.turnstileSiteKey).toBe('site-key');
    expect(challenge?.formToken).toMatch(/^v1\.\d+\.[\w-]+$/);
  });

  it('passes a human: token signed for this event, filled after 3 s, Turnstile ok', async () => {
    const { guard, verify, advance } = setup();
    const { formToken } = guard.challengeFor('ann', 'intro') ?? { formToken: '' };
    advance(MIN_FILL_MS + 1);

    await guard.check({ ...target, bot: { formToken, turnstileToken: 'tok' } });

    expect(verify).toHaveBeenCalledWith('tok', { ip: '203.0.113.9', action: 'booking' });
  });

  it('accepts the same event regardless of username/slug case', async () => {
    const { guard, advance } = setup();
    const { formToken } = guard.challengeFor('Ann', 'Intro') ?? { formToken: '' };
    advance(MIN_FILL_MS + 1);

    await expect(
      guard.check({ ...target, bot: { formToken, turnstileToken: 'tok' } }),
    ).resolves.toBeUndefined();
  });

  describe('refuses with one generic message (never says which check failed)', () => {
    const cases: [string, (g: ReturnType<typeof setup>) => unknown, string][] = [
      [
        'a filled honeypot',
        ({ guard, advance }) => {
          const { formToken } = guard.challengeFor('ann', 'intro') ?? { formToken: '' };
          advance(MIN_FILL_MS + 1);
          return { formToken, turnstileToken: 'tok', website: 'https://spam.example' };
        },
        'honeypot',
      ],
      [
        'a submit under 3 s after render',
        ({ guard, advance }) => {
          const { formToken } = guard.challengeFor('ann', 'intro') ?? { formToken: '' };
          advance(MIN_FILL_MS - 1);
          return { formToken, turnstileToken: 'tok' };
        },
        'too-fast',
      ],
      [
        'a form older than 2 h',
        ({ guard, advance }) => {
          const { formToken } = guard.challengeFor('ann', 'intro') ?? { formToken: '' };
          advance(MAX_FORM_AGE_MS + 1);
          return { formToken, turnstileToken: 'tok' };
        },
        'too-old',
      ],
      [
        'a tampered timestamp',
        ({ guard, advance }) => {
          const { formToken } = guard.challengeFor('ann', 'intro') ?? { formToken: '' };
          advance(MIN_FILL_MS + 1);
          const [version, issued, mac] = formToken.split('.');
          return {
            formToken: `${String(version)}.${String(Number(issued) - 60_000)}.${String(mac)}`,
            turnstileToken: 'tok',
          };
        },
        'form-token',
      ],
      [
        'a token signed for another event',
        ({ guard, advance }) => {
          const { formToken } = guard.challengeFor('ann', 'other') ?? { formToken: '' };
          advance(MIN_FILL_MS + 1);
          return { formToken, turnstileToken: 'tok' };
        },
        'form-token',
      ],
      ['no form token at all', () => ({ turnstileToken: 'tok' }), 'form-token'],
      ['a bot field that is not the expected shape', () => ({ nope: 1 }), 'malformed'],
    ];

    it.each(cases)('%s', async (_name, build, reason) => {
      const harness = setup();
      const bot = build(harness);

      const error = await rejection(harness.guard.check({ ...target, bot }));

      expect(error.message).toBe('Please try again');
      expect(error.details).toBeUndefined();
      expect(harness.verify).not.toHaveBeenCalled();
      expect(harness.logger.info).toHaveBeenCalledWith(
        { botGuard: { reason, ipHash: expect.stringMatching(/^[0-9a-f]{16}$/) } },
        'Booking refused by bot guard',
      );
      expect(JSON.stringify(harness.logger.info.mock.calls)).not.toContain('203.0.113.9');
    });
  });

  it('refuses when Turnstile rejects the token', async () => {
    const { guard, advance } = setup({ turnstile: { ok: false, reason: 'rejected' } });
    const { formToken } = guard.challengeFor('ann', 'intro') ?? { formToken: '' };
    advance(MIN_FILL_MS + 1);

    const error = await rejection(
      guard.check({ ...target, bot: { formToken, turnstileToken: 'x' } }),
    );

    expect(error.message).toBe('Please try again');
  });

  it('fails closed when siteverify is unavailable, and flags it for alerting', async () => {
    const { guard, advance, logger } = setup({ turnstile: { ok: false, reason: 'unavailable' } });
    const { formToken } = guard.challengeFor('ann', 'intro') ?? { formToken: '' };
    advance(MIN_FILL_MS + 1);

    await rejection(guard.check({ ...target, bot: { formToken, turnstileToken: 'x' } }));

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ metric: 'bot_guard.siteverify_unavailable' }),
      expect.any(String),
    );
  });

  it('without Turnstile configured, runs the honeypot and timing checks only', async () => {
    const { guard, advance } = setup({ withTurnstile: false });
    const challenge = guard.challengeFor('ann', 'intro');
    advance(MIN_FILL_MS + 1);

    expect(challenge?.turnstileSiteKey).toBeNull();
    await expect(
      guard.check({ ...target, bot: { formToken: challenge?.formToken } }),
    ).resolves.toBeUndefined();
  });
});

describe('disabled bot guard', () => {
  it('offers no challenge and lets everything through', async () => {
    expect(disabledBotGuard.challengeFor('ann', 'intro')).toBeNull();
    await expect(disabledBotGuard.check({ ...target, bot: undefined })).resolves.toBeUndefined();
  });
});
