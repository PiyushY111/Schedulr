import { renderCustomMessage } from '@scheduler/email-templates';
import type { RenderedEmail, TemplateData, TemplateKey } from '@scheduler/email-templates';
import { toIsoUtc } from '@scheduler/scheduling';
import type { TemplateSlot } from '@scheduler/shared';

import { renderCustomTemplate } from '../custom-templates/render';
import { resolveTemplate } from '../custom-templates/resolve';
import type { TemplateCandidates } from '../custom-templates/resolve';

import { customizableEmail } from './email-vars';

/** Loads the two rows that can apply (one query; Prisma implementation in the worker). */
export interface TemplateLookup {
  candidates(bookingId: string, slot: TemplateSlot): Promise<TemplateCandidates>;
}

export interface CustomizeInput<K extends TemplateKey = TemplateKey> {
  template: K;
  data: TemplateData<K>;
  to: string;
  bookingId?: string | undefined;
}

export type Customization =
  | { kind: 'default' }
  /** `source`: `custom:<templateId>@<updatedAt ISO>`, recorded on the message's first event. */
  | { kind: 'custom'; rendered: RenderedEmail; source: string }
  /** The override could not be rendered: send the default and record why (never drop mail). */
  | { kind: 'fallback'; templateId: string; error: string };

const DEFAULT: Customization = { kind: 'default' };

/**
 * Phase 10 M2: picks the owner's wording at send time (event → global → built-in), so edits also
 * reach reminders queued before them. A custom body renders in the standard layout; a failure
 * falls back to the built-in template.
 */
export function createTemplateCustomizer({ lookup }: { lookup: TemplateLookup }) {
  async function customize(input: CustomizeInput): Promise<Customization> {
    if (input.bookingId === undefined) return DEFAULT;
    const email = customizableEmail(input.template, input.data, input.to);
    if (email === null) return DEFAULT;
    const resolution = resolveTemplate(await lookup.candidates(input.bookingId, email.slot));
    if (resolution.source === 'default') return DEFAULT;
    const { template } = resolution;
    try {
      const { subject, html, text } = renderCustomTemplate(
        { trigger: email.slot.trigger, subject: template.subject, body: template.body },
        email.vars,
      );
      const body = await renderCustomMessage({
        preheader: subject,
        bodyHtml: html,
        bodyText: text,
        unsubscribeUrl: email.unsubscribeUrl,
      });
      return {
        kind: 'custom',
        rendered: { subject, ...body },
        source: `custom:${template.id}@${toIsoUtc(template.updatedAt)}`,
      };
    } catch (error) {
      return {
        kind: 'fallback',
        templateId: template.id,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  return { customize };
}

export type TemplateCustomizer = ReturnType<typeof createTemplateCustomizer>;
