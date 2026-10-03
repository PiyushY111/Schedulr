# @scheduler/email-templates

React Email templates with a typed registry (`registry.ts`): each key has a zod data schema, a
category (drives suppression and priority) and a subject. `renderTemplate(key, data)` returns
subject (single line), HTML and plain text. Times are formatted in the recipient's zone.

Preview every template with its fixture: `pnpm --filter @scheduler/email-templates dev`
(http://localhost:3030).
