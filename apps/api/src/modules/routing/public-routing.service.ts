import { answersSchemaFor, evaluate, routingSubmitSchema } from '@scheduler/routing';
import type {
  PublicRoutingForm,
  RoutingDestination,
  RoutingSubmit,
  RoutingTarget,
} from '@scheduler/routing';
import { normaliseUsername, usernameIssue } from '@scheduler/shared';
import type { PublicBotCheck, PublicQuestion } from '@scheduler/shared';

import { NotFoundError, ValidationError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import { generateToken, hashToken } from '../../lib/tokens';
import { validationDetails } from '../../middleware/validate';
import type { BotGuard } from '../bookings/bot-guard';

import { bookingLink, externalLink } from './destination';
import type { NewSubmission, RoutingRepository } from './routing.repository';
import { formOf, usableEvent } from './routing.service';

export interface PublicRoutingDeps {
  repository: RoutingRepository;
  questions: { publicFor(eventTypeId: string): Promise<PublicQuestion[]> };
  botGuard: Pick<BotGuard, 'challengeFor' | 'check'>;
  webUrl: string;
  logger: Logger;
}

export interface SubmitCommand {
  username: string;
  slug: string;
  body: unknown;
  /** The body's `bot` member, taken off before the strict schema sees it. */
  bot: unknown;
  ip: string | undefined;
}

const notFound = () => new NotFoundError('Form not found');

/** Bot-check scope: event slugs never contain `/`, so a form's tokens are its own. */
const botSlug = (slug: string) => `r/${slug}`;

/** When neither the rule's event nor the fallback can book any more. */
const UNAVAILABLE = 'This form cannot book a meeting right now. Please try again later.';

interface Resolved {
  destination: RoutingDestination;
  submission: Pick<NewSubmission, 'targetType' | 'targetEventTypeId' | 'tokenHash'>;
}

/** Phase 13 M4: the public routing form at `/:username/r/:slug`. */
export function createPublicRoutingService(deps: PublicRoutingDeps) {
  const { repository } = deps;

  async function formAt(username: string, slug: string) {
    if (usernameIssue(username) !== undefined) throw notFound();
    const row = await repository.findPublic(normaliseUsername(username), slug.toLowerCase());
    if (row === null) throw notFound();
    return { row, form: formOf(row) };
  }

  /** Null when the target is an event that can no longer be booked (then: the fallback). */
  async function resolve(
    target: RoutingTarget,
    context: {
      ownerId: string;
      username: string;
      answers: Record<string, unknown>;
      utm: RoutingSubmit['utm'];
    },
  ): Promise<Resolved | null> {
    if (target.type === 'message') {
      return {
        destination: { type: 'message', text: target.text },
        submission: { targetType: 'MESSAGE', targetEventTypeId: null, tokenHash: null },
      };
    }
    if (target.type === 'external_url') {
      return {
        destination: { type: 'external_url', url: externalLink(target, context.utm) },
        submission: { targetType: 'EXTERNAL_URL', targetEventTypeId: null, tokenHash: null },
      };
    }
    const event = await repository.findTargetEvent(context.ownerId, target.eventTypeId);
    if (!usableEvent(event) || !event.active) return null;
    // Opaque and single-purpose: only its hash is stored; the booking made with it links back.
    const token = generateToken();
    const url = bookingLink({
      webUrl: deps.webUrl,
      username: context.username,
      eventSlug: event.slug,
      questions: await deps.questions.publicFor(event.id),
      prefill: target.prefill,
      answers: context.answers,
      token,
    });
    return {
      destination: { type: 'event_type', url },
      submission: {
        targetType: 'EVENT_TYPE',
        targetEventTypeId: event.id,
        tokenHash: hashToken(token),
      },
    };
  }

  return {
    async page(
      username: string,
      slug: string,
    ): Promise<{ form: PublicRoutingForm; botCheck?: PublicBotCheck }> {
      const { row, form } = await formAt(username, slug);
      const botCheck = deps.botGuard.challengeFor(row.username, botSlug(row.slug));
      const page = { title: row.title, description: row.description, fields: form.fields };
      return botCheck === null ? { form: page } : { form: page, botCheck };
    },

    /**
     * Validates the answers against the form's fields, picks the target (first matching rule,
     * else the fallback), stores the submission and says where to go. A rule whose event was
     * turned off since falls back (logged), so a visitor is never stranded.
     */
    async submit({ username, slug, body, bot, ip }: SubmitCommand): Promise<RoutingDestination> {
      const { row, form } = await formAt(username, slug);
      await deps.botGuard.check({ bot, username: row.username, slug: botSlug(row.slug), ip });
      const request = routingSubmitSchema.safeParse(body);
      if (!request.success) {
        throw new ValidationError('Invalid request', {
          details: { body: validationDetails(request.error) },
        });
      }
      const parsed = answersSchemaFor(form.fields).safeParse(request.data.answers);
      if (!parsed.success) {
        throw new ValidationError('Invalid request', {
          details: { body: validationDetails(parsed.error) },
        });
      }
      const answers = Object.fromEntries(
        Object.entries(parsed.data).filter(([, value]) => value !== undefined),
      );
      const result = evaluate(form, answers);
      const context = {
        ownerId: row.ownerId,
        username: row.username,
        answers,
        utm: request.data.utm,
      };
      let matchedRuleId = result.matched === 'fallback' ? null : result.matched.ruleId;
      let resolved = await resolve(result.target, context);
      if (resolved === null && matchedRuleId !== null) {
        deps.logger.warn(
          { event: 'routing.target_unavailable', formId: row.id, ruleId: matchedRuleId },
          'A routing rule points at an event that cannot be booked; using the fallback',
        );
        matchedRuleId = null;
        resolved = await resolve(form.fallback, context);
      }
      const final: Resolved = resolved ?? {
        destination: { type: 'message', text: UNAVAILABLE },
        submission: { targetType: 'MESSAGE', targetEventTypeId: null, tokenHash: null },
      };
      await repository.insertSubmission({
        formId: row.id,
        answers,
        matchedRuleId,
        ...final.submission,
      });
      return final.destination;
    },
  };
}

export type PublicRoutingService = ReturnType<typeof createPublicRoutingService>;
