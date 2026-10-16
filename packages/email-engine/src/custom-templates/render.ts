import { escapeAttr, escapeHtml, isHttpsUrl, isSafeVariableUrl, stripHeaderBreaks } from './escape';
import type { Block, Inline, LinkTarget } from './markdown-lite';
import type { Token } from './tokenizer';
import { analyseTemplate, SUBJECT_MAX } from './validate';
import type { CustomTemplateSource, TemplateIssue, ValidateOptions } from './validate';
import { lookupVariable } from './whitelist';
import type { NotificationTrigger } from './whitelist';

/**
 * Values by variable name (`invitee.name`, `booking.answers.company`, …), already formatted for
 * the recipient. Missing, null and undefined all render as empty.
 */
export type TemplateVars = Readonly<Record<string, string | null | undefined>>;

export interface RenderedCustomEmail {
  subject: string;
  /** Body HTML (only `p, br, strong, em, a, ul, li`), wrapped in the layout by the caller. */
  html: string;
  text: string;
}

/** A stored template that cannot be rendered: the caller falls back to the built-in default. */
export class TemplateRenderError extends Error {
  override readonly name = 'TemplateRenderError';

  constructor(
    message: string,
    readonly issues: readonly TemplateIssue[] = [],
  ) {
    super(message);
  }
}

const valueOf = (vars: TemplateVars, name: string): string => vars[name] ?? '';

/** The URL a link points to, or null when there is no safe one (the text stays, unlinked). */
function hrefOf(trigger: NotificationTrigger, target: LinkTarget, vars: TemplateVars) {
  if (target.kind === 'literal') return isHttpsUrl(target.url) ? target.url : null;
  if (target.kind === 'mixed') return null;
  if (lookupVariable(trigger, target.token.name)?.kind !== 'url') return null;
  const value = valueOf(vars, target.token.name).trim();
  return value !== '' && isSafeVariableUrl(value) ? value : null;
}

function inlineHtml(trigger: NotificationTrigger, nodes: readonly Inline[], vars: TemplateVars) {
  const render = (node: Inline): string => {
    switch (node.type) {
      case 'text':
        return escapeHtml(node.value);
      case 'variable':
        return escapeHtml(valueOf(vars, node.token.name));
      case 'br':
        return '<br>';
      case 'strong':
      case 'em':
        return `<${node.type}>${node.children.map(render).join('')}</${node.type}>`;
      case 'link': {
        const inner = node.children.map(render).join('');
        const href = hrefOf(trigger, node.href, vars);
        return href === null ? inner : `<a href="${escapeAttr(href)}" rel="noopener">${inner}</a>`;
      }
    }
  };
  return nodes.map(render).join('');
}

function inlineText(trigger: NotificationTrigger, nodes: readonly Inline[], vars: TemplateVars) {
  const render = (node: Inline): string => {
    switch (node.type) {
      case 'text':
        return node.value;
      case 'variable':
        return valueOf(vars, node.token.name);
      case 'br':
        return '\n';
      case 'strong':
      case 'em':
        return node.children.map(render).join('');
      case 'link': {
        const inner = node.children.map(render).join('');
        const href = hrefOf(trigger, node.href, vars);
        if (href === null) return inner;
        return inner === '' || inner === href ? href : `${inner} (${href})`;
      }
    }
  };
  return nodes.map(render).join('');
}

function bodyHtml(trigger: NotificationTrigger, blocks: readonly Block[], vars: TemplateVars) {
  return blocks
    .map((block) =>
      block.type === 'p'
        ? `<p>${inlineHtml(trigger, block.children, vars)}</p>`
        : `<ul>${block.items.map((item) => `<li>${inlineHtml(trigger, item, vars)}</li>`).join('')}</ul>`,
    )
    .join('\n');
}

function bodyText(trigger: NotificationTrigger, blocks: readonly Block[], vars: TemplateVars) {
  return blocks
    .map((block) =>
      block.type === 'p'
        ? inlineText(trigger, block.children, vars)
        : block.items.map((item) => `- ${inlineText(trigger, item, vars)}`).join('\n'),
    )
    .join('\n\n');
}

function subjectOf(tokens: readonly Token[], vars: TemplateVars): string {
  const raw = tokens
    .map((token) => (token.type === 'text' ? token.value : valueOf(vars, token.name)))
    .join('');
  return stripHeaderBreaks(raw).slice(0, SUBJECT_MAX).trim();
}

/**
 * Renders a custom template for one recipient. Re-validates first (a stored row may predate a
 * whitelist change) and throws {@link TemplateRenderError} rather than send something broken.
 * Variable values are escaped for where they land: HTML text, a link attribute, or a one-line
 * subject; plain text is left as is.
 */
export function renderCustomTemplate(
  template: CustomTemplateSource,
  vars: TemplateVars,
  options: ValidateOptions = {},
): RenderedCustomEmail {
  const { issues, subjectTokens, blocks } = analyseTemplate(template, options);
  if (issues.length > 0) throw new TemplateRenderError('The template does not validate', issues);
  const text = bodyText(template.trigger, blocks, vars);
  if (text.trim() === '') throw new TemplateRenderError('The template rendered an empty body');
  return {
    subject: subjectOf(subjectTokens, vars),
    html: bodyHtml(template.trigger, blocks, vars),
    text,
  };
}
