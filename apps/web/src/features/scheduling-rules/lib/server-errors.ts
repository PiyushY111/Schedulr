import { ApiError } from '../../../lib/api-client.ts';

interface IssueDetails {
  body?: { issues?: { path?: (string | number)[]; message?: string }[] };
}

/**
 * A 400's issues as `config.limit`-style paths (the form's field names), first message per path.
 * The API reports config problems under `config.*`, like the shared schema does.
 */
export function serverIssues(error: unknown): { path: string; message: string }[] {
  if (!(error instanceof ApiError) || error.code !== 'VALIDATION_FAILED') return [];
  const issues = (error.details as IssueDetails | undefined)?.body?.issues ?? [];
  const seen = new Set<string>();
  return issues.flatMap(({ path = [], message }) => {
    const key = path.map(String).join('.');
    if (key === '' || message === undefined || seen.has(key)) return [];
    seen.add(key);
    return [{ path: key, message }];
  });
}
