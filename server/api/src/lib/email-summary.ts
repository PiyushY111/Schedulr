/** A short, owner-readable reason from an email event's detail (SMTP reply or DSN diagnostic). */
export function emailEventSummary(detail: unknown): string | null {
  if (typeof detail !== 'object' || detail === null) return null;
  const fields = detail as Record<string, unknown>;
  const text = [fields.diagnostic, fields.response, fields.reason].find(
    (value) => typeof value === 'string',
  );
  return typeof text === 'string' ? text.slice(0, 200) : null;
}
