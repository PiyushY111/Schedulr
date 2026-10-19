const REDACTED = '[redacted]';

/**
 * Path segments that are capabilities: whoever holds the URL can act on it. Each pattern captures
 * the prefix to keep and matches the token after it. Owner routes (`/polls/:id`) use plain ids and
 * stay readable.
 */
const TOKEN_PATHS: readonly RegExp[] = [
  // Phase 6 manage links, Phase 10 feedback and reschedule requests, Phase 11 links/polls/snippets.
  /(\/public\/(?:manage|links|polls|q|feedback|reschedule-requests)\/)[^/?#]+/g,
  // Phase 11 M4: a voter's edit token.
  /(\/public\/polls\/[^/?#]+\/votes\/)[^/?#]+/g,
  // Phase 13 M0: co-host invites (preview and accept).
  /(\/auth\/invites\/)[^/?#]+/g,
  // Phase 7 one-click unsubscribe, Phase 10 M8 open (`.gif`) and click tracking.
  /(\/email\/(?:unsubscribe|t\/o|t\/c)\/)[^/?#]+/g,
];

/** Request logs never carry the secret tokens of anonymous links. */
export function redactPathTokens(url: string): string {
  return TOKEN_PATHS.reduce((path, pattern) => path.replace(pattern, `$1${REDACTED}`), url);
}
