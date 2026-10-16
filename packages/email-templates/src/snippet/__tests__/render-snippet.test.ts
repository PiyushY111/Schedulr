import { describe, expect, it } from 'vitest';

import { renderSnippetHtml, renderSnippetText, snippetSlotLabel, zoneAbbreviation } from '../index';
import type { SnippetEmail } from '../index';

/** Phase 11 M6: the email-safe snippet the owner pastes into their own email client. */
const SLOTS = [
  {
    startUtc: '2026-10-14T05:00:00Z',
    endUtc: '2026-10-14T05:30:00Z',
    url: 'https://app.example.com/q/aaa.bbb',
  },
  {
    startUtc: '2026-10-14T08:30:00Z',
    endUtc: '2026-10-14T09:00:00Z',
    url: 'https://app.example.com/q/ccc.ddd',
  },
  {
    startUtc: '2026-10-15T04:30:00Z',
    endUtc: '2026-10-15T05:00:00Z',
    url: 'https://app.example.com/q/eee.fff',
  },
];

const [FIRST, SECOND] = SLOTS as [(typeof SLOTS)[number], (typeof SLOTS)[number]];

const EMAIL: SnippetEmail = {
  eventTitle: 'Intro call',
  durationMin: 30,
  timeZone: 'Asia/Kolkata',
  eventUrl: 'https://app.example.com/asha/intro',
  slots: SLOTS,
};

describe('zoneAbbreviation', () => {
  it('prefers a lettered abbreviation over a GMT offset', () => {
    const instant = Date.UTC(2026, 9, 14);

    expect(zoneAbbreviation('Asia/Kolkata', instant)).toBe('IST');
    expect(zoneAbbreviation('America/New_York', instant)).toBe('EDT');
    expect(zoneAbbreviation('Europe/Berlin', instant)).toBe('CEST');
    expect(zoneAbbreviation('UTC', instant)).toBe('UTC');
  });

  it('falls back to the offset when no locale names the zone', () => {
    expect(zoneAbbreviation('America/Sao_Paulo', Date.UTC(2026, 9, 14))).toBe('GMT-3');
  });
});

describe('snippetSlotLabel', () => {
  it('shows the local day, the time range and the zone abbreviation', () => {
    expect(snippetSlotLabel(FIRST, 'Asia/Kolkata')).toBe('Wed 14 Oct · 10:30–11:00 IST');
  });

  it('follows the chosen zone', () => {
    expect(snippetSlotLabel(FIRST, 'America/New_York')).toBe('Wed 14 Oct · 01:00–01:30 EDT');
  });
});

describe('renderSnippetHtml', () => {
  const html = renderSnippetHtml(EMAIL);

  it('has no scripts, style blocks, classes or external resources', () => {
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<style/i);
    expect(html).not.toMatch(/class=/i);
    expect(html).not.toMatch(/<link/i);
    expect(html).not.toMatch(/<img/i);
    expect(html).not.toMatch(/@import|url\(/i);
  });

  it('renders each time as a button linking to its own signed link', () => {
    for (const slot of SLOTS) expect(html).toContain(`href="${slot.url}"`);
    expect(html).toContain('>Wed 14 Oct · 10:30–11:00 IST</a>');
    expect(html.match(/bgcolor="#/g)).toHaveLength(SLOTS.length);
  });

  it('names the event, its length, the zone and the event page', () => {
    expect(html).toContain('Pick a time for <strong>Intro call</strong> (30 minutes)');
    expect(html).toContain('Asia/Kolkata');
    expect(html).toContain('Or see all times: <a href="https://app.example.com/asha/intro"');
  });

  it('escapes every owner-provided string', () => {
    const hostile = renderSnippetHtml({ ...EMAIL, eventTitle: `<b>&"'` });

    expect(hostile).not.toContain('<b>');
    expect(hostile).toContain('&lt;b&gt;&amp;&quot;&#39;');
  });

  it('escapes URLs in attributes', () => {
    const tricky = renderSnippetHtml({
      ...EMAIL,
      eventUrl: 'https://app.example.com/a"onmouseover="x',
    });

    expect(tricky).not.toContain('"onmouseover="');
    expect(tricky).toContain('a&quot;onmouseover=&quot;x');
  });

  it('refuses a link that is not http(s)', () => {
    expect(() =>
      renderSnippetHtml({ ...EMAIL, slots: [{ ...FIRST, url: 'javascript:alert(1)' }] }),
    ).toThrow(/http/);
  });

  it('stays under 10 KB with five times', () => {
    const five = renderSnippetHtml({
      ...EMAIL,
      slots: [...SLOTS, FIRST, SECOND],
    });

    expect(new TextEncoder().encode(five).length).toBeLessThan(10 * 1024);
  });

  it('matches the snapshot', () => {
    expect(html).toMatchSnapshot();
  });
});

describe('renderSnippetText', () => {
  it('has one line per time with its link, and the event page', () => {
    const lines = renderSnippetText(EMAIL).split('\n');

    expect(lines[0]).toBe('Pick a time for Intro call (30 minutes):');
    expect(lines.filter((line) => line.startsWith('• '))).toEqual([
      '• Wed 14 Oct, 10:30–11:00 IST — https://app.example.com/q/aaa.bbb',
      '• Wed 14 Oct, 14:00–14:30 IST — https://app.example.com/q/ccc.ddd',
      '• Thu 15 Oct, 10:00–10:30 IST — https://app.example.com/q/eee.fff',
    ]);
    expect(lines.at(-1)).toBe('Or see all times: https://app.example.com/asha/intro');
    expect(lines).toContain('Times in Asia/Kolkata.');
  });
});
