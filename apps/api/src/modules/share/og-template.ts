/**
 * Phase 12 M5: the 1200×630 share card as satori elements (plain objects, no JSX: the API has
 * no React). Flexbox only. Nothing private: the host's name, the event and how to book it.
 */
export interface OgCard {
  /** Big line: the event title, or the host's name on a profile card. */
  heading: string;
  /** Small line above it: the host's name, or "Book a time" on a profile card. */
  kicker: string;
  /** Facts under the heading (duration, place, group size). */
  facts: string[];
  /** The two initials in the badge. */
  initials: string;
}

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;
const HEADING_MAX = 90;

const COLORS = { ink: '#14211b', muted: '#52645b', accent: '#2f7a5b', paper: '#f6f8f5' };

interface Node {
  type: string;
  props: Record<string, unknown>;
}

const el = (type: string, style: Record<string, unknown>, children?: unknown): Node => ({
  type,
  props: { style, ...(children === undefined ? {} : { children }) },
});

/** Long titles are cut (satori clamps lines too; this keeps the layout predictable). */
export const clip = (text: string, max = HEADING_MAX) =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;

export const initialsOf = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('') || '·';

export function ogElement(card: OgCard): Node {
  const badge = el(
    'div',
    {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: 96,
      height: 96,
      borderRadius: 48,
      background: COLORS.accent,
      color: '#fff',
      fontSize: 40,
      fontWeight: 700,
    },
    card.initials,
  );
  const facts = el(
    'div',
    { display: 'flex', flexWrap: 'wrap', gap: 16, marginTop: 28 },
    card.facts.map((fact) =>
      el(
        'div',
        {
          display: 'flex',
          padding: '10px 20px',
          borderRadius: 999,
          background: '#e3ece6',
          color: COLORS.ink,
          fontSize: 28,
        },
        fact,
      ),
    ),
  );
  return el(
    'div',
    {
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'space-between',
      width: OG_WIDTH,
      height: OG_HEIGHT,
      padding: 72,
      background: COLORS.paper,
      fontFamily: 'Manrope',
    },
    [
      el('div', { display: 'flex', alignItems: 'center', gap: 28 }, [
        badge,
        el('div', { display: 'flex', fontSize: 32, color: COLORS.muted }, clip(card.kicker, 60)),
      ]),
      el('div', { display: 'flex', flexDirection: 'column' }, [
        el(
          'div',
          {
            display: 'block',
            fontSize: 68,
            fontWeight: 700,
            lineHeight: 1.15,
            color: COLORS.ink,
            lineClamp: 2,
          },
          clip(card.heading),
        ),
        facts,
      ]),
      el(
        'div',
        { display: 'flex', fontSize: 26, color: COLORS.accent, fontWeight: 700 },
        'Book a time · Schedulr',
      ),
    ],
  );
}
