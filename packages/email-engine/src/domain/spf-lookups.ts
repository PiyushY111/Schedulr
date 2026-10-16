/** A TXT lookup (`DnsResolve` fits; declared here so dns-check can import this module). */
export type TxtResolve = (name: string, rrtype: 'TXT') => Promise<unknown>;

/** RFC 7208 §4.6.4: more DNS-querying terms than this is a permerror at every receiver. */
export const SPF_LOOKUP_LIMIT = 10;
/** Stops runaway include chains long before they could matter. */
const MAX_DEPTH = 10;

export interface SpfLookupCount {
  lookups: number;
  problems: string[];
}

const NOT_FOUND = new Set(['ENOTFOUND', 'ENODATA']);
const LOOKUP_MECHANISMS = new Set(['a', 'mx', 'ptr', 'exists']);

async function spfRecordOf(domain: string, resolve: TxtResolve): Promise<string | null> {
  let answers: string[][];
  try {
    answers = (await resolve(domain, 'TXT')) as string[][];
  } catch (err) {
    if (NOT_FOUND.has((err as { code?: string }).code ?? '')) return null;
    throw err;
  }
  const records = answers.map((chunks) => chunks.join('')).filter((r) => /^v=spf1(\s|$)/i.test(r));
  return records[0] ?? null;
}

/** `include:x` → ['include', 'x']; qualifiers (+-~?) dropped; `redirect=x` → ['redirect', 'x']. */
function termsOf(record: string): [string, string][] {
  return record
    .split(/\s+/)
    .slice(1)
    .filter((term) => term !== '')
    .map((term): [string, string] => {
      const bare = term.replace(/^[+~?-]/, '');
      const separator = bare.search(/[:=/]/);
      if (separator === -1) return [bare.toLowerCase(), ''];
      return [bare.slice(0, separator).toLowerCase(), bare.slice(separator + 1)];
    });
}

/**
 * Counts the DNS-querying terms of a domain's SPF record, following include: and redirect=
 * (Phase 10 M9). Authorization itself is evaluated by mailauth; this explains *why* a record that
 * grew through nested includes now fails everywhere.
 */
export async function countSpfLookups(
  domain: string,
  resolve: TxtResolve,
): Promise<SpfLookupCount> {
  const problems: string[] = [];
  let lookups = 0;

  async function visit(name: string, chain: readonly string[]): Promise<void> {
    const record = await spfRecordOf(name, resolve);
    if (record === null) return;
    for (const [mechanism, argument] of termsOf(record)) {
      if (LOOKUP_MECHANISMS.has(mechanism)) lookups += 1;
      if (mechanism !== 'include' && mechanism !== 'redirect') continue;
      lookups += 1;
      const target = argument.toLowerCase().replace(/\.$/, '');
      if (chain.includes(target)) {
        problems.push(`include loop at ${target}`);
        continue;
      }
      if (chain.length >= MAX_DEPTH) continue;
      if ((await spfRecordOf(target, resolve)) === null) {
        problems.push(`${mechanism}:${target} has no SPF record`);
        continue;
      }
      await visit(target, [...chain, target]);
    }
  }

  const start = domain.toLowerCase();
  await visit(start, [start]);
  return { lookups, problems };
}
