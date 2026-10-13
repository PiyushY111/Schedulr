import { DmarcReportError, extractDmarcXml, parseDmarcReport } from '@scheduler/email-engine';
import type { DmarcAggregateReport } from '@scheduler/email-engine';

export type DmarcOutcome =
  | { action: 'dmarc_stored'; orgName: string; reportId: string; records: number }
  | { action: 'dmarc_duplicate'; orgName: string; reportId: string }
  | { action: 'dmarc_ignored'; reason: string }
  | { action: 'dmarc_rejected'; reason: string };

export interface DmarcIngestDeps {
  repository: {
    isSendingDomain(domain: string): Promise<boolean>;
    /** False when (orgName, reportId) is already stored. */
    saveDmarcReport(report: DmarcAggregateReport): Promise<boolean>;
  };
  logger: { info(obj: object, msg: string): void; warn(obj: object, msg: string): void };
}

/**
 * Phase 10 M10: a report mailed to `dmarc@<bounce domain>` → extracted (zip/gzip/xml, size- and
 * ratio-capped), parsed (no DTD), stored once per (org, report id). A bad report is logged and
 * dropped: retrying would never fix it.
 */
export function createDmarcIngest({ repository, logger }: DmarcIngestDeps) {
  return async (raw: string): Promise<DmarcOutcome> => {
    let report: DmarcAggregateReport;
    try {
      report = parseDmarcReport(extractDmarcXml(raw).xml);
    } catch (error) {
      if (!(error instanceof DmarcReportError)) throw error;
      logger.warn({ event: 'dmarc.rejected', reason: error.message }, 'DMARC report rejected');
      return { action: 'dmarc_rejected', reason: error.message };
    }
    if (!(await repository.isSendingDomain(report.domain))) {
      return { action: 'dmarc_ignored', reason: `not our domain: ${report.domain}` };
    }
    const { orgName, reportId } = report;
    if (!(await repository.saveDmarcReport(report))) {
      return { action: 'dmarc_duplicate', orgName, reportId };
    }
    logger.info(
      { event: 'dmarc.stored', orgName, reportId, records: report.records.length },
      'DMARC aggregate report stored',
    );
    return { action: 'dmarc_stored', orgName, reportId, records: report.records.length };
  };
}
