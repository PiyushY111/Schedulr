import { isHttpsUrl } from './escape';
import { parseMarkdownLite } from './markdown-lite';
import type { Block, Inline } from './markdown-lite';
import { positionsOf, tokenize } from './tokenizer';
import type { Token } from './tokenizer';
import { answerKeyOf, lookupVariable } from './whitelist';
import type { NotificationTrigger } from './whitelist';

export const SUBJECT_MAX = 200;
export const BODY_MAX = 20_000;

export interface CustomTemplateSource {
  trigger: NotificationTrigger;
  subject: string;
  /** Markdown-lite (D1). */
  body: string;
}

export type TemplateIssueCode =
  | 'malformed_token'
  | 'unknown_variable'
  | 'non_url_link_variable'
  | 'unsafe_link'
  | 'subject_empty'
  | 'subject_too_long'
  | 'body_empty'
  | 'body_too_long';

/** One problem, positioned for the editor (1-based line and column in that field). */
export interface TemplateIssue {
  field: 'subject' | 'body';
  code: TemplateIssueCode;
  message: string;
  line: number;
  column: number;
}

export interface ValidateOptions {
  /**
   * The event's question keys, for an event-specific template: `booking.answers.<key>` must name
   * one of them. Omitted (global templates): any key is allowed and renders empty if missing.
   */
  answerKeys?: readonly string[] | null | undefined;
}

/** The parsed template plus every issue: what the renderer works from. */
export interface AnalysedTemplate {
  issues: TemplateIssue[];
  subjectTokens: Token[];
  blocks: Block[];
}

/** The editor's textarea and stored rows may carry CRLF; positions are on the LF form. */
export const normaliseBody = (body: string): string => body.replace(/\r\n?/g, '\n');

interface PositionedIssue extends TemplateIssue {
  offset: number;
}

function variableIssue(
  trigger: NotificationTrigger,
  name: string,
  options: ValidateOptions,
): { code: TemplateIssueCode; message: string } | null {
  const spec = lookupVariable(trigger, name);
  const key = answerKeyOf(name);
  const unknownAnswer =
    key !== null &&
    options.answerKeys !== undefined &&
    options.answerKeys !== null &&
    !options.answerKeys.includes(key);
  if (spec === null || unknownAnswer) {
    return { code: 'unknown_variable', message: `${name} is not available in this email` };
  }
  return null;
}

function* inlines(nodes: readonly Inline[]): Generator<Inline> {
  for (const node of nodes) {
    yield node;
    if (node.type === 'strong' || node.type === 'em' || node.type === 'link') {
      yield* inlines(node.children);
    }
  }
}

function* blockInlines(blocks: readonly Block[]): Generator<Inline> {
  for (const block of blocks) {
    if (block.type === 'p') yield* inlines(block.children);
    else for (const item of block.items) yield* inlines(item);
  }
}

function linkIssue(
  trigger: NotificationTrigger,
  node: Extract<Inline, { type: 'link' }>,
): Omit<PositionedIssue, 'field' | 'line' | 'column'> | null {
  const { href } = node;
  if (href.kind === 'variable') {
    const spec = lookupVariable(trigger, href.token.name);
    // An unknown variable is reported once, as unknown_variable.
    if (spec === null || spec.kind === 'url') return null;
    return {
      code: 'non_url_link_variable',
      message: `${href.token.name} is not a link; use a URL variable or an https address`,
      offset: href.token.offset,
    };
  }
  if (href.kind === 'literal' && isHttpsUrl(href.url)) return null;
  return {
    code: 'unsafe_link',
    message: 'A link must be an https:// address or a single URL variable',
    offset: href.offset,
  };
}

function bodyIssues(
  trigger: NotificationTrigger,
  body: string,
  options: ValidateOptions,
): { issues: PositionedIssue[]; blocks: Block[] } {
  const at = positionsOf(body);
  const issue = (code: TemplateIssueCode, message: string, offset: number): PositionedIssue => {
    const { line, column } = at(offset);
    return { field: 'body', code, message, offset, line, column };
  };
  const { tokens, issues: tokenIssues } = tokenize(body);
  const blocks = parseMarkdownLite(tokens);
  const issues = tokenIssues.map((problem) => issue(problem.code, problem.message, problem.offset));
  if (body.length > BODY_MAX) {
    issues.push(issue('body_too_long', `Use at most ${String(BODY_MAX)} characters`, 0));
  }
  if (body.trim() === '') issues.push(issue('body_empty', 'Write the email body', 0));
  for (const node of blockInlines(blocks)) {
    if (node.type === 'variable') {
      const problem = variableIssue(trigger, node.token.name, options);
      if (problem !== null) issues.push(issue(problem.code, problem.message, node.token.offset));
    } else if (node.type === 'link') {
      const problem = linkIssue(trigger, node);
      if (problem !== null) issues.push(issue(problem.code, problem.message, problem.offset));
    }
  }
  return { issues, blocks };
}

function subjectIssues(
  trigger: NotificationTrigger,
  subject: string,
  options: ValidateOptions,
): { issues: PositionedIssue[]; tokens: Token[] } {
  const at = positionsOf(subject);
  const issue = (code: TemplateIssueCode, message: string, offset: number): PositionedIssue => {
    const { line, column } = at(offset);
    return { field: 'subject', code, message, offset, line, column };
  };
  const { tokens, issues: tokenIssues } = tokenize(subject);
  const issues = tokenIssues.map((problem) => issue(problem.code, problem.message, problem.offset));
  if (subject.length > SUBJECT_MAX) {
    issues.push(issue('subject_too_long', `Use at most ${String(SUBJECT_MAX)} characters`, 0));
  }
  if (subject.trim() === '') issues.push(issue('subject_empty', 'Write a subject', 0));
  for (const token of tokens) {
    if (token.type !== 'variable') continue;
    const problem = variableIssue(trigger, token.name, options);
    if (problem !== null) issues.push(issue(problem.code, problem.message, token.offset));
  }
  return { issues, tokens };
}

const strip = ({ offset: _offset, ...issue }: PositionedIssue): TemplateIssue => issue;

/** Parses both fields once; issues in source order (subject first). */
export function analyseTemplate(
  template: CustomTemplateSource,
  options: ValidateOptions = {},
): AnalysedTemplate {
  const subject = subjectIssues(template.trigger, template.subject, options);
  const body = bodyIssues(template.trigger, normaliseBody(template.body), options);
  const byOffset = (a: PositionedIssue, b: PositionedIssue) => a.offset - b.offset;
  return {
    issues: [...subject.issues.sort(byOffset), ...body.issues.sort(byOffset)].map(strip),
    subjectTokens: subject.tokens,
    blocks: body.blocks,
  };
}

/**
 * What the editor shows on save (and the API's 400 details): unknown variables for the trigger,
 * malformed tokens, unsafe link targets, missing or oversized fields. Empty when the template
 * can be saved.
 */
export const validateTemplate = (
  template: CustomTemplateSource,
  options: ValidateOptions = {},
): TemplateIssue[] => analyseTemplate(template, options).issues;
