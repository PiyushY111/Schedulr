import type { BounceKind } from './record-problem';

/** From an enhanced status code (Phase 7 M4 table): mailbox full is soft, 5.7.x is policy. */
export function bounceKindOf(enhanced: string | null): BounceKind {
  if (enhanced === '5.2.2') return 'soft';
  if (enhanced?.startsWith('5.7.') === true) return 'policy';
  return 'hard';
}
