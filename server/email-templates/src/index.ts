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
export { describeLeadTime, formatMeetingTime } from './format';
export type { MeetingTimeOptions, TimeFormat } from './format';
export { fixtures } from './fixtures';
