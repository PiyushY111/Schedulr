import { renderCustomMessage } from '@scheduler/email-templates';
import type { TemplatePreview } from '@scheduler/shared';

import { renderCustomTemplate, TemplateRenderError } from '../custom-templates/render';
import type { TemplateVars } from '../custom-templates/render';
import type { CustomTemplateSource, ValidateOptions } from '../custom-templates/validate';
import { validateTemplate } from '../custom-templates/validate';

/**
 * The editor's live preview (Phase 10 M2): the whole email as it would be sent, in the standard
 * layout, or the issues that stop it. Never stores or sends anything.
 */
export async function renderTemplatePreview(
  template: CustomTemplateSource,
  vars: TemplateVars,
  options: ValidateOptions = {},
): Promise<TemplatePreview> {
  const issues = validateTemplate(template, options);
  if (issues.length > 0) return { rendered: null, issues };
  try {
    const { subject, html, text } = renderCustomTemplate(template, vars, options);
    const body = await renderCustomMessage({ preheader: subject, bodyHtml: html, bodyText: text });
    return { rendered: { subject, ...body }, issues: [] };
  } catch (error) {
    if (!(error instanceof TemplateRenderError)) throw error;
    // Valid, but every value it shows is empty for this booking.
    return {
      rendered: null,
      issues: [{ field: 'body', code: 'body_empty', message: error.message, line: 1, column: 1 }],
    };
  }
}
