export { registry, isTemplateKey, TEMPLATE_KEYS } from './registry';
export type {
  EmailCategory,
  RenderedBody,
  TemplateData,
  TemplateDefinition,
  TemplateKey,
} from './registry';
export { categoryOf, parseTemplateData, renderTemplate, TemplateDataError } from './render';
export type { RenderedEmail } from './render';
export {
  describeDuration,
  describeLeadTime,
  formatInstant,
  formatMeetingParts,
  formatMeetingTime,
} from './format';
export type { MeetingParts, MeetingTimeOptions, TimeFormat } from './format';
export { fixtures } from './fixtures';
export { CustomMessage } from './custom/CustomMessage';
export { renderCustomMessage } from './custom/render-custom-message';
export type { CustomMessageProps } from './custom/CustomMessage';
export type {
  BookingCancelledData,
  BookingConfirmedInviteeData,
  BookingConfirmedOwnerData,
  BookingFollowUpData,
  BookingRescheduleRequestedData,
  BookingReminderData,
  BookingRescheduledData,
  MeetingData,
} from './schemas';
