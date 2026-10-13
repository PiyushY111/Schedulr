import { describe, expect, it } from 'vitest';

import { fixtures } from '../fixtures';
import { categoryOf, renderTemplate } from '../render';

describe('alert.delivery (Phase 10 M7)', () => {
  const data = fixtures['alert.delivery'];

  it('says what is wrong and links to the overview', async () => {
    const { subject, text } = await renderTemplate('alert.delivery', data);

    expect(subject).toBe('Critical: Bounce rate is high');
    expect(text).toContain(data.summary);
    expect(text).toContain(data.overviewUrl);
    expect(categoryOf('alert.delivery')).toBe('ALERT');
  });

  it('marks warnings as such', async () => {
    const { subject } = await renderTemplate('alert.delivery', { ...data, severity: 'WARNING' });

    expect(subject).toBe('Warning: Bounce rate is high');
  });
});
