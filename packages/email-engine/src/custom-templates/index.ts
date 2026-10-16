// Phase 10 M1/M2: the pure custom-template renderer. Its own entry point so the API can validate
// and preview templates without loading the rest of the engine.
export { escapeHtml, isHttpsUrl, isSafeVariableUrl, stripHeaderBreaks } from './escape';
export { renderCustomTemplate, TemplateRenderError } from './render';
export type { RenderedCustomEmail, TemplateVars } from './render';
export { sampleVars } from './sample-vars';
export { BODY_MAX, SUBJECT_MAX, validateTemplate } from './validate';
export type {
  CustomTemplateSource,
  TemplateIssue,
  TemplateIssueCode,
  ValidateOptions,
} from './validate';
export {
  answerKey,
  lookupVariable,
  NOTIFICATION_AUDIENCES,
  NOTIFICATION_TRIGGERS,
  TRIGGER_VARIABLES,
  variablesFor,
} from './whitelist';
export type {
  NotificationAudience,
  NotificationTrigger,
  VariableKind,
  VariableSpec,
} from './whitelist';
export { defaultTemplate } from './defaults';
export type { TemplateSourceText } from './defaults';
export { resolveTemplate } from './resolve';
export type { Resolution, StoredTemplate, TemplateCandidates } from './resolve';
