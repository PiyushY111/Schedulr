import type { AuthEmailKind, SendAuthEmailPayload } from '@scheduler/jobs';
import { AUTH_TOKEN_TTL_MINUTES } from '@scheduler/shared';

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

type TemplateData = SendAuthEmailPayload['data'];

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);

function describeMinutes(minutes: number): string {
  if (minutes % 60 !== 0) return `${String(minutes)} minutes`;
  const hours = minutes / 60;
  return hours === 1 ? '1 hour' : `${String(hours)} hours`;
}

interface Template {
  subject: string;
  /** Plain-text paragraphs (escaped for HTML automatically). */
  intro: (data: TemplateData) => string;
  action?: { label: string; ttlMinutes: number };
  outro: string;
}

const IGNORE = "If you didn't ask for this, you can ignore this email.";
const CONTACT = "If this wasn't you, reset your password straight away.";

const TEMPLATES: Readonly<Record<AuthEmailKind, Template>> = {
  'verify-email': {
    subject: 'Verify your email address',
    intro: () => 'Confirm this is your email address to finish setting up your account.',
    action: { label: 'Verify email', ttlMinutes: AUTH_TOKEN_TTL_MINUTES.EMAIL_VERIFY },
    outro: IGNORE,
  },
  'reset-password': {
    subject: 'Reset your password',
    intro: () => 'Someone asked to reset the password for your account.',
    action: { label: 'Choose a new password', ttlMinutes: AUTH_TOKEN_TTL_MINUTES.PASSWORD_RESET },
    outro: IGNORE,
  },
  'email-change': {
    subject: 'Confirm your new email address',
    intro: () => 'Confirm this address to make it the email for your account.',
    action: { label: 'Confirm new email', ttlMinutes: AUTH_TOKEN_TTL_MINUTES.EMAIL_CHANGE },
    outro: IGNORE,
  },
  'password-changed': {
    subject: 'Your password was changed',
    intro: () =>
      'The password for your account was just changed, and other devices were signed out.',
    outro: CONTACT,
  },
  'email-changed-notice': {
    subject: 'Your email address was changed',
    intro: ({ newEmail }) =>
      `The email for your account was changed to ${newEmail ?? 'a new address'}. This address will no longer receive account emails.`,
    outro: CONTACT,
  },
};

const BUTTON_STYLE =
  'display:inline-block;padding:12px 20px;background:#2563eb;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600';

function renderHtml(template: Template, data: TemplateData, link: string | undefined): string {
  const paragraph = (text: string) => `<p style="margin:0 0 16px">${escapeHtml(text)}</p>`;
  const action =
    template.action === undefined || link === undefined
      ? ''
      : [
          `<p style="margin:24px 0"><a href="${escapeHtml(link)}" style="${BUTTON_STYLE}">${escapeHtml(template.action.label)}</a></p>`,
          paragraph(`This link expires in ${describeMinutes(template.action.ttlMinutes)}.`),
          `<p style="margin:0 0 16px;font-size:13px;color:#555555">Or paste this link into your browser:<br><a href="${escapeHtml(link)}" style="color:#2563eb;word-break:break-all">${escapeHtml(link)}</a></p>`,
        ].join('');
  return [
    '<!doctype html><html><body style="margin:0;padding:24px;background:#f5f5f5">',
    '<div style="max-width:560px;margin:0 auto;padding:32px;background:#ffffff;border-radius:8px;font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.5;color:#111111">',
    paragraph(`Hi ${data.name},`),
    paragraph(template.intro(data)),
    action,
    paragraph(template.outro),
    '</div></body></html>',
  ].join('');
}

function renderText(template: Template, data: TemplateData, link: string | undefined): string {
  const action =
    template.action === undefined || link === undefined
      ? []
      : [
          `${template.action.label}: ${link}`,
          `This link expires in ${describeMinutes(template.action.ttlMinutes)}.`,
        ];
  return [`Hi ${data.name},`, template.intro(data), ...action, template.outro].join('\n\n');
}

/** Minimal inline-styled auth emails (React Email templates arrive in Phase 7). */
export function renderAuthEmail(kind: AuthEmailKind, data: TemplateData): RenderedEmail {
  const template = TEMPLATES[kind];
  if (template.action !== undefined && data.link === undefined) {
    throw new Error(`Auth email "${kind}" needs a link`);
  }
  return {
    subject: template.subject,
    html: renderHtml(template, data, data.link),
    text: renderText(template, data, data.link),
  };
}
