import { overallStatus } from '@scheduler/email-engine';
import type { CheckResult, DnsRecord } from '@scheduler/email-engine';

const INDENT = '    ';

/** `domain:add` / `domain:records` output: TXT values as quoted ≤ 255-char strings to paste. */
export function formatRecords(records: readonly DnsRecord[]): string {
  return records
    .map((record) => {
      const lines = [`# ${record.purpose}`];
      if (record.strings === undefined) {
        lines.push(`${record.name}  ${record.type}  ${record.value}`);
      } else {
        lines.push(`${record.name}  ${record.type}`);
        lines.push(...record.strings.map((part) => `${INDENT}"${part}"`));
      }
      if (record.note !== undefined) lines.push(`${INDENT}(${record.note})`);
      return lines.join('\n');
    })
    .join('\n\n');
}

/** `domain:check` output: one row per check, then the overall status. */
export function formatChecks(results: readonly CheckResult[]): string {
  const width = Math.max(...results.map(({ check }) => check.length));
  const rows = results.map(
    ({ check, status, detail }) => `${check.padEnd(width)}  ${status.toUpperCase()}  ${detail}`,
  );
  return [...rows, '', `Overall: ${overallStatus(results).toUpperCase()}`].join('\n');
}
