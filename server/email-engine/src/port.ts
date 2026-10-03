/**
 * The mail-sending contract. Auth emails use it from Phase 2 through the dev adapter; the Phase 7
 * engine implements the same port, so callers never change.
 */
/** Phase 2 port categories; M6 maps them onto the engine's EmailCategory. */
export type MailerCategory = 'auth' | 'booking' | 'reminder' | 'system';

export interface EmailAttachment {
  filename: string;
  contentType: string;
  content: string;
  /** iTIP method for `.ics` invites (Phase 6). */
  method?: 'REQUEST' | 'CANCEL';
}

export interface OutboundEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
  category: MailerCategory;
  headers?: Record<string, string>;
  /** Stable id for the logical message; the Phase 7 engine uses it to drop duplicates. */
  dedupeKey?: string;
  attachments?: EmailAttachment[];
}

export interface MailerPort {
  send(email: OutboundEmail): Promise<{ messageId: string }>;
}

export interface MailerErrorOptions {
  /** True when retrying cannot succeed (e.g. SMTP 5xx); false for timeouts, 4xx, network. */
  permanent: boolean;
  cause?: unknown;
}

/** The only error a MailerPort throws. */
export class MailerError extends Error {
  override readonly name = 'MailerError';
  readonly permanent: boolean;

  constructor(message: string, { permanent, cause }: MailerErrorOptions) {
    super(message, { cause });
    this.permanent = permanent;
  }
}
