/** A DMARC report that cannot be read; the message says why (logged and recorded, never thrown on). */
export class DmarcReportError extends Error {
  override readonly name = 'DmarcReportError';
}
