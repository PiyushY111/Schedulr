# @scheduler/routing

Pure routing-form logic (Phase 13 M4, decision D9): the form schema, condition operators and
`evaluate(form, answers)`. Zero I/O and no Prisma types — the API maps database rows into these
Zod-parsed shapes; the web app's test panel runs the same `evaluate()`.
