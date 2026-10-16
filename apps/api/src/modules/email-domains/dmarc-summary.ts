import type { DmarcSourceView, DmarcSummaryView } from '@scheduler/shared';

export interface DmarcRowInput {
  sourceIp: string;
  count: number;
  dkimResult: string;
  spfResult: string;
}

const rate = (part: number, whole: number) => (whole === 0 ? null : part / whole);

/**
 * Phase 10 M10: aggregate rows → pass rates and volume per source. A source that is not ours and
 * fails both DKIM and SPF is flagged as spoofing (forwarders usually keep DKIM passing).
 */
export function summarizeDmarc(
  rows: readonly DmarcRowInput[],
  ourIps: readonly string[],
): Omit<DmarcSummaryView, 'days' | 'reports'> {
  const bySource = new Map<string, DmarcSourceView>();
  let messages = 0;
  let dkimPass = 0;
  let spfPass = 0;
  let ours = 0;
  let oursPass = 0;
  for (const { sourceIp, count, dkimResult, spfResult } of rows) {
    const dkim = dkimResult === 'pass' ? count : 0;
    const spf = spfResult === 'pass' ? count : 0;
    const isOurs = ourIps.includes(sourceIp);
    messages += count;
    dkimPass += dkim;
    spfPass += spf;
    if (isOurs) {
      ours += count;
      if (dkim > 0 || spf > 0) oursPass += count;
    }
    const source = bySource.get(sourceIp) ?? {
      ip: sourceIp,
      messages: 0,
      dkimPass: 0,
      spfPass: 0,
      ours: isOurs,
      spoofing: false,
    };
    bySource.set(sourceIp, {
      ...source,
      messages: source.messages + count,
      dkimPass: source.dkimPass + dkim,
      spfPass: source.spfPass + spf,
    });
  }
  const sources = [...bySource.values()]
    .map((source) => ({
      ...source,
      spoofing: !source.ours && source.dkimPass === 0 && source.spfPass === 0,
    }))
    .sort((a, b) => b.messages - a.messages);
  return {
    messages,
    dkimPassRate: rate(dkimPass, messages),
    spfPassRate: rate(spfPass, messages),
    oursPassRate: rate(oursPass, ours),
    sources,
  };
}
