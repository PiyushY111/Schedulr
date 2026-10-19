import { describe, expect, it } from 'vitest';

import { STYLES } from '../styles';

describe('shadow-root styles', () => {
  it('keep a hidden popup hidden (`.backdrop{display:flex}` would beat the browser’s [hidden] rule)', () => {
    expect(STYLES).toContain('[hidden]{display:none!important}');
  });
});
