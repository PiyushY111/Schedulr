# Routing forms

Phase 13 M4. A routing form asks a few questions, then sends the visitor to an event's booking page
(prefilled), an external `https://` page, or a message. Schemas live in `packages/routing`
(`schema.ts`, `api.ts`); evaluation is `evaluate()` in `packages/routing/src/evaluate.ts` (pure).

## Owner endpoints

All under `/api/v1/routing-forms`, signed in, owner only (co-hosts get 403). Responses use the
usual envelope.

| Method and path             | Does                                                             |
| --------------------------- | ---------------------------------------------------------------- |
| `GET /`                     | the owner's forms                                                |
| `POST /`                    | create (`title`, `slug`, `description?`, `fields?`, `fallback`)  |
| `GET /:id`                  | one form with fields and rules                                   |
| `PATCH /:id`                | any of title, slug, description, fallback, active                |
| `DELETE /:id`               | delete (submissions go with it)                                  |
| `PUT /:id/fields`           | replace the fields (at most 30)                                  |
| `POST /:id/rules`           | add a rule (at most 50)                                          |
| `PUT /:id/rules/order`      | reorder: the ids in their new order                              |
| `PATCH /:id/rules/:ruleId`  | edit a rule                                                      |
| `DELETE /:id/rules/:ruleId` | remove a rule                                                    |
| `POST /:id/test`            | evaluate sample answers; returns the target and a per-rule trace |
| `GET /:id/stats`            | submissions, how many booked, counts per rule and fallback       |
| `GET /:id/submissions.csv`  | every submission as CSV (`no-store`)                             |

### Fields

`SHORT_TEXT`, `LONG_TEXT`, `EMAIL`, `PHONE`, `SINGLE_SELECT`, `MULTI_SELECT` (up to 50 options),
`NUMBER`. Each has an `id` (`[A-Za-z0-9_-]{1,40}`), a label and `required`.

### Rules

A rule has `match: 'all' | 'any'`, 1–20 conditions and a target. Rules are tried in `position`
order; the first that matches wins, otherwise the form's `fallback` (required). Conditions are
`{ fieldId, operator, value, negate? }`. Answers and values compare trimmed and case-insensitively.

| Field type            | Operators                                                 |
| --------------------- | --------------------------------------------------------- |
| text, email, phone    | `equals`, `not_equals`, `contains`, `in_list`, `is_empty` |
| single select, number | `equals`, `not_equals`, `in_list`, `is_empty`             |
| multi select          | `equals` (exactly that set), `contains`, `is_empty`       |

Any operator can be negated (`is_empty` + `negate` = "is not empty"). The schema refuses an
operator a field type does not allow, and a condition on an unknown field.

### Targets

```ts
{ type: 'event_type', eventTypeId, prefill?: { [fieldId]: 'name' | 'email' | questionId } }
{ type: 'external_url', url /* https only, ≤ 2048 */, passUtm?: boolean }
{ type: 'message', text /* ≤ 2000, a little markdown, rendered escaped */ }
```

## Public endpoints

Mounted at `/api/v1/public/routing/:username/:formSlug` (`routing` is a reserved username). The
web page is `/:username/r/:formSlug`.

| Method | Returns                                                                                  | Limit (per IP)                  |
| ------ | ---------------------------------------------------------------------------------------- | ------------------------------- |
| `GET`  | `{ form: { title, description, fields }, botCheck? }` — never the rules                  | 60 a minute, fails open         |
| `POST` | `{ target: { type: 'event_type' \| 'external_url', url } \| { type: 'message', text } }` | 10 per 10 minutes, fails closed |

`POST` body: `{ answers: { [fieldId]: value }, utm?: { utm_source, … }, bot? }`. `bot` is the
usual honeypot / Turnstile check (scoped to `r/<slug>`). The answers are validated against the
form's own fields (422 with field details). An inactive or unknown form is 404.

What happens on submit:

1. Evaluate the rules; store a `routing_submissions` row with the answers and the matched rule.
2. `event_type` target: build the booking link, with prefilled `name`, `email` and `aN` question
   answers. Each value goes through the booking form's own validation first; one the booking would
   refuse is dropped. The link carries `rs=<token>`: 32 random bytes, only the hash is stored.
3. A rule whose event was turned off since falls back (logged as `routing.target_unavailable`).
   If the fallback cannot book either, the visitor gets a "try again later" message.
4. `external_url` with `passUtm`: the visitor's UTM values are added to the URL.

### Linking the booking

The booking page sends the `rs` token as `routingToken` in `POST /public/bookings`. Inside the
booking transaction the matching submission (same owner and event, at most 24 hours old, not
yet linked) gets the booking's id. A wrong or used token links nothing and never fails the booking.
