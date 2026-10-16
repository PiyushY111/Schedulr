import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { renderCustomTemplate, TemplateRenderError } from '../render';

const confirmed = (body: string, subject = 'Subject') => ({
  trigger: 'BOOKING_CONFIRMED' as const,
  subject,
  body,
});

describe('renderCustomTemplate — escaping', () => {
  it('escapes a variable in HTML and keeps it raw in plain text', () => {
    const out = renderCustomTemplate(confirmed('Hi {{ invitee.name }}'), {
      'invitee.name': '<script>alert(1)</script>',
    });

    expect(out.html).toBe('<p>Hi &lt;script&gt;alert(1)&lt;/script&gt;</p>');
    expect(out.text).toBe('Hi <script>alert(1)</script>');
  });

  it('escapes quotes in link text and in the href attribute', () => {
    const out = renderCustomTemplate(
      confirmed('[Hi {{ invitee.name }}]({{ booking.manage_url }})'),
      {
        'invitee.name': 'Ann "The Ace" O\'Neil',
        'booking.manage_url': 'https://app.example.test/manage?a=1&b="2"',
      },
    );

    expect(out.html).toBe(
      '<p><a href="https://app.example.test/manage?a=1&amp;b=&quot;2&quot;" rel="noopener">' +
        'Hi Ann &quot;The Ace&quot; O&#39;Neil</a></p>',
    );
    expect(out.text).toBe('Hi Ann "The Ace" O\'Neil (https://app.example.test/manage?a=1&b="2")');
  });

  it('keeps a subject on one line whatever a variable contains (no header injection)', () => {
    const out = renderCustomTemplate(
      { trigger: 'RESCHEDULE_REQUESTED', subject: 'Note: {{ owner.message }}', body: 'x' },
      { 'owner.message': 'please\r\nBcc: victim@example.test\u2028more\u2029end' },
    );

    expect(out.subject).toBe('Note: please Bcc: victim@example.test more end');
  });

  it('caps a rendered subject at 200 characters', () => {
    const out = renderCustomTemplate(confirmed('x', '{{ invitee.name }}'), {
      'invitee.name': 'a'.repeat(500),
    });

    expect(out.subject).toHaveLength(200);
  });

  it('renders \\{{ as a literal {{', () => {
    expect(renderCustomTemplate(confirmed('Use \\{{literal}}'), {}).html).toBe(
      '<p>Use {{literal}}</p>',
    );
  });

  it('renders a missing optional value as empty, never "undefined" or "null"', () => {
    const out = renderCustomTemplate(
      {
        trigger: 'BOOKING_CANCELLED',
        subject: 'Why: {{ booking.cancel_reason }}',
        body: 'Why: {{ booking.cancel_reason }}.',
      },
      { 'booking.cancel_reason': null },
    );

    expect(out.subject).toBe('Why:');
    expect(out.html).toBe('<p>Why: .</p>');
    expect(out.text).not.toMatch(/undefined|null/);
  });
});

describe('renderCustomTemplate — Markdown-lite', () => {
  const body = [
    'Hi **{{ invitee.first_name }}**,',
    'your *{{ event.title }}* is booked.',
    '',
    '- {{ booking.date }}',
    '- {{ booking.time }}',
    '',
    'Questions? See [our FAQ](https://example.test/faq).',
  ].join('\n');
  const vars = {
    'invitee.first_name': 'Ann',
    'event.title': 'Intro call',
    'booking.date': 'Monday 5 October',
    'booking.time': '10:00–10:30',
  };

  it('renders paragraphs, hard line breaks, bold, italic, lists and links to HTML', () => {
    expect(renderCustomTemplate(confirmed(body), vars).html).toBe(
      '<p>Hi <strong>Ann</strong>,<br>your <em>Intro call</em> is booked.</p>\n' +
        '<ul><li>Monday 5 October</li><li>10:00–10:30</li></ul>\n' +
        '<p>Questions? See <a href="https://example.test/faq" rel="noopener">our FAQ</a>.</p>',
    );
  });

  it('renders readable plain text, links as "text (url)"', () => {
    expect(renderCustomTemplate(confirmed(body), vars).text).toBe(
      'Hi Ann,\nyour Intro call is booked.\n\n' +
        '- Monday 5 October\n- 10:00–10:30\n\n' +
        'Questions? See our FAQ (https://example.test/faq).',
    );
  });

  it('only ever emits its own tags: raw HTML in the source is text', () => {
    const out = renderCustomTemplate(confirmed('<img src=x onerror=alert(1)> <b>hi</b>'), {});

    expect(out.html).toBe('<p>&lt;img src=x onerror=alert(1)&gt; &lt;b&gt;hi&lt;/b&gt;</p>');
  });

  it('drops the link (keeps its text) when a url variable is empty or not a web link', () => {
    const out = renderCustomTemplate(confirmed('[Join]({{ booking.meeting_url }})'), {
      'booking.meeting_url': 'javascript:alert(1)',
    });
    const empty = renderCustomTemplate(confirmed('[Join]({{ booking.meeting_url }})'), {});

    expect(out.html).toBe('<p>Join</p>');
    expect(empty.html).toBe('<p>Join</p>');
    expect(empty.text).toBe('Join');
  });

  it('accepts http only for local development hosts in url variables', () => {
    const out = renderCustomTemplate(confirmed('[Manage]({{ booking.manage_url }})'), {
      'booking.manage_url': 'http://localhost:5173/manage/abc',
    });

    expect(out.html).toContain('href="http://localhost:5173/manage/abc"');
  });

  it('treats unmatched markers as text', () => {
    expect(renderCustomTemplate(confirmed('2 * 3 = 6 and [not a link] and **open'), {}).html).toBe(
      '<p>2 * 3 = 6 and [not a link] and **open</p>',
    );
  });

  it('skips closers that follow a space or belong to a ** pair', () => {
    expect(renderCustomTemplate(confirmed('*a *b*'), {}).html).toBe('<p><em>a *b</em></p>');
    expect(renderCustomTemplate(confirmed('*see **this** now*'), {}).html).toBe(
      '<p><em>see <strong>this</strong> now</em></p>',
    );
  });

  it('normalises CRLF line endings', () => {
    expect(renderCustomTemplate(confirmed('a\r\nb\r\n\r\nc'), {}).html).toBe(
      '<p>a<br>b</p>\n<p>c</p>',
    );
  });
});

describe('renderCustomTemplate — refusals', () => {
  it('throws TemplateRenderError for a template that does not validate', () => {
    expect(() =>
      renderCustomTemplate(
        { trigger: 'FOLLOW_UP', subject: 's', body: '{{ booking.cancel_reason }}' },
        {},
      ),
    ).toThrow(TemplateRenderError);
  });

  it('throws when the body renders to nothing', () => {
    expect(() => renderCustomTemplate(confirmed('{{ booking.location }}'), {})).toThrow(
      TemplateRenderError,
    );
  });
});

describe('renderCustomTemplate — property', () => {
  const OWN_TAGS = /<\/?(?:p|strong|em|ul|li)>|<br>|<a href="[^"<>]*" rel="noopener">|<\/a>/g;

  it('never lets a "<" from any variable value through unescaped', () => {
    const template = confirmed(
      'Hi {{ invitee.name }} **{{ event.title }}** *{{ owner.name }}*\n' +
        '- {{ booking.location }}\n\n[{{ invitee.first_name }}]({{ booking.manage_url }})',
    );
    fc.assert(
      fc.property(
        fc.record({
          'invitee.name': fc.string(),
          'event.title': fc.string(),
          'owner.name': fc.string(),
          'booking.location': fc.string({ minLength: 1 }),
          'invitee.first_name': fc.string(),
          'booking.manage_url': fc.oneof(
            fc.webUrl(),
            fc.string().map((tail) => `https://example.test/${tail}`),
          ),
        }),
        (vars) => {
          const { html } = renderCustomTemplate(template, vars);
          expect(html.replace(OWN_TAGS, '')).not.toContain('<');
        },
      ),
    );
  });
});
