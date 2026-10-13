import type { EmailCategoryValue, EmailStatusValue, SuppressionReasonValue } from './schemas';

export interface EmailEventSummary {
  type: string;
  at: string;
  /** A short reason from the event detail (SMTP reply, DSN diagnostic). */
  summary: string | null;
}

/** One row of the message log. */
export interface EmailMessageListItem {
  id: string;
  to: string;
  toName: string | null;
  subject: string;
  category: EmailCategoryValue;
  status: EmailStatusValue;
  templateKey: string;
  createdAt: string;
  sentAt: string | null;
  bookingId: string | null;
  resentFromId: string | null;
  lastEvent: EmailEventSummary | null;
}

export interface EmailMessagesPage {
  items: EmailMessageListItem[];
  nextCursor: string | null;
}

export interface EmailEventView extends EmailEventSummary {
  id: string;
  /** The event's detail as stored (SMTP code, MX host, DSN status …). */
  detail: Record<string, unknown> | null;
}

/** `GET /email/messages/:id`: the message, its timeline (oldest first) and its links. */
export interface EmailMessageDetail extends EmailMessageListItem {
  fromEmail: string;
  fromName: string | null;
  replyTo: string | null;
  messageIdHdr: string;
  attempts: number;
  mxHost: string | null;
  lastResponse: string | null;
  /** Null once the retention job purged it (`bodyPurgedAt`). */
  html: string | null;
  text: string | null;
  bodyPurgedAt: string | null;
  hasHeaders: boolean;
  trackingEnabled: boolean;
  /** The booking's public id, for "View booking". */
  bookingUid: string | null;
  resends: { id: string; status: EmailStatusValue; createdAt: string }[];
  events: EmailEventView[];
}

export interface TestSendTemplate {
  key: string;
  category: EmailCategoryValue | null;
}

export interface SuppressionView {
  id: string;
  email: string;
  scope: 'ALL' | 'REMINDER';
  reason: SuppressionReasonValue;
  sourceMessageId: string | null;
  createdAt: string;
}

export interface SuppressionsPage {
  items: SuppressionView[];
  nextCursor: string | null;
}
