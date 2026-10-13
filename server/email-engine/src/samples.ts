import { fixtures, isTemplateKey, renderTemplate, TEMPLATE_KEYS } from '@scheduler/email-templates';
import type { RenderedEmail, TemplateKey } from '@scheduler/email-templates';

/** Phase 10 M6: every template "Send test" can render (pre-rendered `raw` mail has no sample). */
export const SAMPLE_TEMPLATES: readonly TemplateKey[] = TEMPLATE_KEYS.filter(
  (key) => key !== 'raw',
);

export const isSampleTemplate = (key: string): key is TemplateKey =>
  isTemplateKey(key) && key !== 'raw';

/** The template rendered with its sample data; null for keys that are not sample templates. */
export async function renderSample(key: string): Promise<RenderedEmail | null> {
  if (!isSampleTemplate(key)) return null;
  return renderTemplate(key, fixtures[key] as never);
}
