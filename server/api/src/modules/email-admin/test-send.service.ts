import { isSampleTemplate, SAMPLE_TEMPLATES, templateRenderer } from '@scheduler/email-engine';
import type { TestSendRequest, TestSendTemplate } from '@scheduler/shared';

import { fieldError } from '../../lib/errors';

export interface TestSendDeps {
  ownerEmail: (userId: string) => Promise<string>;
  enqueueTestSend: (payload: { template: string; to: string }) => Promise<unknown>;
  /** Phase 8 limiter (10 an hour); throws 429. */
  limit: (userId: string) => Promise<void>;
}

/**
 * Phase 10 M6 "Send test": one template with sample data, as TEST mail (left out of stats). To
 * the owner by default; another address is allowed only after a recent sign-in (the route).
 */
export function createTestSendService({ ownerEmail, enqueueTestSend, limit }: TestSendDeps) {
  return {
    templates: (): TestSendTemplate[] =>
      SAMPLE_TEMPLATES.map((key) => ({ key, category: templateRenderer.categoryOf(key) })),

    async send(userId: string, request: TestSendRequest): Promise<{ queued: true; to: string }> {
      if (!isSampleTemplate(request.template)) {
        throw fieldError(['template'], 'Choose one of the email templates');
      }
      await limit(userId);
      const to = request.to ?? (await ownerEmail(userId));
      await enqueueTestSend({ template: request.template, to });
      return { queued: true, to };
    },
  };
}

export type TestSendService = ReturnType<typeof createTestSendService>;
