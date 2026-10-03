import { z } from 'zod';

import { registry } from './registry';
import type { EmailCategory, TemplateData, TemplateDefinition, TemplateKey } from './registry';

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

/** Template data failed its schema: a bug in the caller, never a user error. */
export class TemplateDataError extends Error {
  override readonly name = 'TemplateDataError';

  constructor(
    readonly template: string,
    detail: string,
  ) {
    super(`Invalid data for email template "${template}": ${detail}`);
  }
}

/** Header-injection guard: a subject is one line. */
const singleLine = (subject: string) =>
  subject
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

const definitionOf = (key: TemplateKey) => registry[key] as TemplateDefinition<z.ZodType>;

/** Validates `data` against the template's schema; returns the parsed data (defaults applied). */
export function parseTemplateData<K extends TemplateKey>(key: K, data: TemplateData<K>): unknown {
  const result = definitionOf(key).schema.safeParse(data);
  if (!result.success) throw new TemplateDataError(key, z.prettifyError(result.error));
  return result.data;
}

/** The registry's category for `key`; null when the caller chooses (`raw`). */
export const categoryOf = (key: TemplateKey): EmailCategory | null => registry[key].category;

/** Subject, HTML and plain text for one email. Throws TemplateDataError on invalid data. */
export async function renderTemplate<K extends TemplateKey>(
  key: K,
  data: TemplateData<K>,
): Promise<RenderedEmail> {
  const parsed = parseTemplateData(key, data);
  const definition = definitionOf(key);
  const { html, text } = await definition.render(parsed);
  return { subject: singleLine(definition.subject(parsed)), html, text };
}
