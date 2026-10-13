import type { DomainChecksView } from '@scheduler/shared';

import { checkByName, linkIn } from '../lib/record-checks.ts';

import { DomainSection } from './section.tsx';
import { StatusChip } from './status-chip.tsx';

const BLOCKLIST = 'blocklist:';

/** 4. Sending IP & PTR/HELO, and 5. Reputation (DNS blocklists). */
export function SendingSection({ checks }: { checks: DomainChecksView | undefined }) {
  const rows = checks?.checks ?? [];
  const ptr = checkByName(rows, 'ptr');
  const mx = checkByName(rows, 'mx');
  const blocklists = rows.filter((row) => row.name.startsWith(BLOCKLIST));

  return (
    <>
      <DomainSection
        id="sending"
        title="Sending IP & PTR/HELO"
        description="Receivers trust mail from an IP whose reverse DNS names the host it says hello as."
      >
        <dl className="grid gap-3 sm:grid-cols-2">
          {[
            { label: 'Reverse DNS (PTR) and HELO', check: ptr },
            { label: 'Bounce MX', check: mx },
          ].map(({ label, check }) => (
            <div key={label} className="rounded-lg border p-3">
              <dt className="flex items-center justify-between gap-2 text-sm font-medium">
                {label} <StatusChip status={check?.status} />
              </dt>
              <dd className="mt-1 text-xs break-all text-muted-foreground">
                {check?.detail ?? 'Not checked yet.'}
              </dd>
            </div>
          ))}
        </dl>
        {ptr?.status === 'fail' && (
          <p className="text-sm">
            Set the PTR of the sending IP to <code>MAILER_HELO_HOSTNAME</code> in your VPS
            provider’s panel (often under networking or reverse DNS), and make that name’s A record
            point back at the IP.
          </p>
        )}
      </DomainSection>

      <DomainSection
        id="reputation"
        title="Reputation"
        description="Daily checks of the sending IP and domain on public blocklists. “Warning” means the list did not answer, not that you are listed."
      >
        {blocklists.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No blocklist results yet: they run daily once MAILER_PUBLIC_IP is set on the mailer.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <caption className="sr-only">Blocklist results</caption>
              <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    List
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Status
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Details
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {blocklists.map((row) => {
                  const link = row.status === 'fail' ? linkIn(row.detail) : null;
                  return (
                    <tr key={row.name}>
                      <th scope="row" className="px-3 py-2 text-left font-mono text-xs font-normal">
                        {row.name.slice(BLOCKLIST.length)}
                      </th>
                      <td className="px-3 py-2">
                        <StatusChip status={row.status} />
                      </td>
                      <td className="px-3 py-2 text-xs">
                        {row.detail}
                        {link !== null && (
                          <>
                            {' '}
                            <a
                              href={link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="underline"
                            >
                              Request delisting
                            </a>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </DomainSection>
    </>
  );
}
