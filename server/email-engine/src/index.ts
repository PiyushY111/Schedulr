// The port only. Adapters live at their own entry points (e.g. `@scheduler/email-engine/dev`),
// and dependency-cruiser keeps server/api away from them.
export { MailerError } from './port';
export type {
  EmailAttachment,
  EmailCategory,
  MailerErrorOptions,
  MailerPort,
  OutboundEmail,
} from './port';
