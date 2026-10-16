import { categoryOf, parseTemplateData, renderTemplate } from '@scheduler/email-templates';

import type { TemplateRenderer } from './ports';

/** The React Email registry (packages/email-templates) as the engine's renderer. */
export const templateRenderer: TemplateRenderer = {
  parse: parseTemplateData,
  categoryOf,
  render: renderTemplate,
};
