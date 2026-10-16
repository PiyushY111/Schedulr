// Phase 10 M2: custom templates at send time (worker) and in the editor's preview (API).
export { createTemplateCustomizer } from './customizer';
export type {
  Customization,
  CustomizeInput,
  TemplateCustomizer,
  TemplateLookup,
} from './customizer';
export { bookingPreviewVars, customizableEmail } from './email-vars';
export type { CustomizableEmail, PreviewFacts } from './email-vars';
export { renderTemplatePreview } from './preview';
