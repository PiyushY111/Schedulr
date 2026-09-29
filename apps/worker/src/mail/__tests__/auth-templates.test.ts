import { describe, expect, it } from 'vitest';

import { AUTH_EMAIL_KINDS } from '@scheduler/jobs';

import { renderAuthEmail } from '../auth-templates';

const link = 'http://localhost:5173/auth/verify?token=abc123&x=1';

describe('renderAuthEmail', () => {
  it.each(AUTH_EMAIL_KINDS)('renders %s with subject, html and text', (kind) => {
    const email = renderAuthEmail(kind, { name: 'Jane', link, newEmail: 'new@example.com' });

    expect(email.subject.length).toBeGreaterThan(0);
    expect(email.html).toContain('Jane');
    expect(email.text).toContain('Jane');
  });

  it.each(['verify-email', 'reset-password', 'email-change'] as const)(
    '%s shows the link as a button and as a raw URL, in both parts, with its expiry',
    (kind) => {
      const email = renderAuthEmail(kind, { name: 'Jane', link });
      const escapedLink = link.replace('&', '&amp;');

      expect(email.html).toContain(`href="${escapedLink}"`);
      expect(email.html.split(escapedLink).length - 1).toBeGreaterThanOrEqual(2);
      expect(email.text).toContain(link);
      expect(email.text).toMatch(/expires in (30 minutes|24 hours)/);
      expect(email.html).toMatch(/expires in (30 minutes|24 hours)/);
    },
  );

  it('states 30 minutes for a password reset and 24 hours for verification', () => {
    expect(renderAuthEmail('reset-password', { name: 'J', link }).text).toContain('30 minutes');
    expect(renderAuthEmail('verify-email', { name: 'J', link }).text).toContain('24 hours');
  });

  it('HTML-escapes the name (and everything else interpolated)', () => {
    const email = renderAuthEmail('password-changed', { name: '<script>alert(1)</script>' });

    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('mentions the new address in the email-changed notice', () => {
    const email = renderAuthEmail('email-changed-notice', {
      name: 'J',
      newEmail: 'new@example.com',
    });

    expect(email.text).toContain('new@example.com');
    expect(email.html).toContain('new@example.com');
  });

  it('refuses a link kind without a link (payload bug, not a silent broken email)', () => {
    expect(() => renderAuthEmail('verify-email', { name: 'J' })).toThrow(/link/);
  });
});
