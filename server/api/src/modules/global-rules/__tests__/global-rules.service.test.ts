import { describe, expect, it, vi } from 'vitest';

import { ConflictError, NotFoundError, ValidationError } from '../../../lib/errors';
import type { GlobalRuleRepository, GlobalRuleRow } from '../global-rule.repository';
import { createGlobalRuleService } from '../global-rules.service';

const OWNER = 'owner-1';
const ROW: GlobalRuleRow = {
  id: 'rule-1',
  type: 'MAX_MEETINGS_PER_DAY',
  config: { limit: 3 },
  active: true,
  position: 0,
};

function stubRules(overrides: Partial<GlobalRuleRepository> = {}): GlobalRuleRepository {
  return {
    list: vi.fn(() => Promise.resolve([ROW])),
    views: vi.fn(() => Promise.resolve([])),
    find: vi.fn(() => Promise.resolve(ROW)),
    listActive: vi.fn(() => Promise.resolve([ROW])),
    create: vi.fn(() => Promise.resolve(ROW)),
    update: vi.fn((_owner: string, _id: string, patch) =>
      Promise.resolve({ ...ROW, ...patch } as GlobalRuleRow),
    ),
    remove: vi.fn(() => Promise.resolve(true)),
    ...overrides,
  };
}

const setup = (rules = stubRules()) => {
  const onAvailabilityChange = vi.fn(() => Promise.resolve());
  const preview = vi.fn(() => Promise.resolve({ eventTypeId: 'e', removed: 2, days: [] }));
  const service = createGlobalRuleService({ rules, preview, onAvailabilityChange });
  return { service, rules, onAvailabilityChange, preview };
};

describe('GlobalRuleService', () => {
  it('creates a rule, returns its validated view and invalidates availability', async () => {
    const { service, rules, onAvailabilityChange } = setup();

    const view = await service.create(OWNER, {
      type: 'MAX_MEETINGS_PER_DAY',
      config: { limit: 3 },
    });

    expect(view).toEqual({
      id: 'rule-1',
      type: 'MAX_MEETINGS_PER_DAY',
      config: { limit: 3 },
      active: true,
      position: 0,
    });
    expect(rules.create).toHaveBeenCalledWith(OWNER, {
      type: 'MAX_MEETINGS_PER_DAY',
      config: { limit: 3 },
    });
    expect(onAvailabilityChange).toHaveBeenCalledWith(OWNER);
  });

  it('turns a second singleton into a friendly 409', async () => {
    const { service, onAvailabilityChange } = setup(
      stubRules({ create: vi.fn(() => Promise.reject(new ConflictError('duplicate'))) }),
    );

    const error = await service
      .create(OWNER, { type: 'MIN_GAP', config: { minutes: 10 } })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).message).toBe('You already have this rule; edit it instead');
    expect(onAvailabilityChange).not.toHaveBeenCalled();
  });

  it('validates a patched config against the stored type, with paths under config', async () => {
    const { service, rules } = setup();

    const error = await service
      .update(OWNER, 'rule-1', { config: { limit: 0 } })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).details).toMatchObject({
      body: { issues: [{ path: ['config', 'limit'] }] },
    });
    expect(rules.update).not.toHaveBeenCalled();
  });

  it('refuses a config shaped for another type', async () => {
    const { service } = setup();

    await expect(
      service.update(OWNER, 'rule-1', { config: { minutes: 30 } }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('updates active and config, then invalidates availability', async () => {
    const { service, rules, onAvailabilityChange } = setup();

    const view = await service.update(OWNER, 'rule-1', { active: false, config: { limit: 5 } });

    expect(rules.update).toHaveBeenCalledWith(OWNER, 'rule-1', {
      active: false,
      config: { limit: 5 },
    });
    expect(view).toMatchObject({ active: false, config: { limit: 5 } });
    expect(onAvailabilityChange).toHaveBeenCalledWith(OWNER);
  });

  it('is 404 for a rule that is missing or someone else’s', async () => {
    const { service } = setup(stubRules({ find: vi.fn(() => Promise.resolve(null)) }));

    await expect(service.update(OWNER, 'rule-9', { active: false })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('removes a rule and invalidates; a missing one is 404', async () => {
    const { service, onAvailabilityChange } = setup();
    const missing = setup(stubRules({ remove: vi.fn(() => Promise.resolve(false)) }));

    await service.remove(OWNER, 'rule-1');

    expect(onAvailabilityChange).toHaveBeenCalledWith(OWNER);
    await expect(missing.service.remove(OWNER, 'rule-9')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('delegates previews to the availability engine', async () => {
    const { service, preview } = setup();
    const rule = { type: 'MIN_GAP' as const, config: { minutes: 15 } };

    await expect(service.preview(OWNER, rule)).resolves.toMatchObject({ removed: 2 });
    expect(preview).toHaveBeenCalledWith(OWNER, rule);
  });
});

describe('toRuleViews', () => {
  it('skips and logs a stored rule whose JSON no longer parses', async () => {
    const { toRuleViews } = await import('../global-rule.repository');
    const warn = vi.fn();

    const views = toRuleViews([ROW, { ...ROW, id: 'rule-2', config: { limit: 'three' } }], {
      warn,
    } as never);

    expect(views.map((view) => view.id)).toEqual(['rule-1']);
    expect(warn).toHaveBeenCalledWith(
      { ruleId: 'rule-2', type: 'MAX_MEETINGS_PER_DAY' },
      'Skipping a global rule with invalid config',
    );
  });
});
