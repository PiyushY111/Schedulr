import {
  blocklistChecks,
  checkBlocklists,
  checkDkim,
  planRotation,
  verifiedEverywhere,
} from '@scheduler/email-engine';
import type { CheckResult, DnsResolve, ResolveA } from '@scheduler/email-engine';

import type { MailerRepository, StoredDkimKey } from '../repository';

import type { DomainService, MailerIdentity } from './domain-service';

export interface DomainJobsDeps {
  repository: Pick<
    MailerRepository,
    | 'listDomains'
    | 'findDomainName'
    | 'listDkimKeys'
    | 'activateDkimKey'
    | 'retireDkimKey'
    | 'saveDomainChecks'
  >;
  domains: Pick<DomainService, 'check'>;
  /** Activation changes the signing key: drop decrypted keys so the next send reads the new one. */
  keyCache: { clear(): void };
  /** One resolver per DNS_CHECK_SERVERS entry: a pending key activates when all of them serve it. */
  resolvers: readonly DnsResolve[];
  /** A records through DNSBL_RESOLVER. */
  resolveA: ResolveA;
  identity: { mailerIp: string | undefined; heloHostname: string };
  dqsKey: string | undefined;
  now: () => number;
  logger: { info(obj: object, msg: string): void; warn(obj: object, msg: string): void };
}

const noSpf = () => Promise.resolve('none');

/**
 * Phase 10 M9 `email-domain` jobs, run by the mailer (it has the signer for the DKIM self-test).
 * `domain-check`: rotation progress first, then the DNS checks (so a just-activated key is checked
 * at once). `blocklist-check`: DNSBLs for the mailer IP and every domain.
 */
export function createDomainJobs(deps: DomainJobsDeps) {
  const { repository, logger } = deps;

  /** How many resolvers serve the pending key exactly. */
  async function verify(domain: string, key: StoredDkimKey): Promise<CheckResult[]> {
    return Promise.all(
      deps.resolvers.map((resolve) =>
        checkDkim(
          domain,
          { selector: key.selector, publicKey: key.publicKey, label: 'dkim' },
          { resolve, evaluateSpf: noSpf },
        ),
      ),
    );
  }

  /** Runs due rotation steps; returns the `dkim-rotation` row (empty when nothing is rotating). */
  async function advanceRotation(id: string, domain: string): Promise<CheckResult[]> {
    const keys = await repository.listDkimKeys(id);
    const now = deps.now();
    const pending = keys.find((key) => key.status === 'PENDING_DNS');
    const results = pending === undefined ? [] : await verify(domain, pending);
    const verified = new Set(
      pending !== undefined && verifiedEverywhere(results) ? [pending.id] : [],
    );
    let row: CheckResult[] = [];
    if (pending !== undefined) {
      const serving = results.filter((result) => result.status === 'pass').length;
      row = [
        {
          check: 'dkim-rotation',
          status: 'warn',
          detail: `${pending.selector} waiting for DNS: ${String(serving)} of ${String(results.length)} resolvers serve it`,
        },
      ];
    }
    for (const step of planRotation({ keys, verified, now })) {
      if (step.kind === 'retire') {
        await repository.retireDkimKey(step.keyId, now);
        logger.info(
          { event: 'dkim.retired', domain, keyId: step.keyId },
          'Retired an old DKIM key',
        );
        continue;
      }
      const activated = await repository.activateDkimKey({
        domainId: id,
        keyId: step.keyId,
        retiring: step.retiring,
        retireAfter: step.retireAfter,
        now,
      });
      if (!activated) continue;
      deps.keyCache.clear();
      logger.info(
        { event: 'dkim.activated', domain, keyId: step.keyId, retiring: step.retiring },
        'Activated the new DKIM key',
      );
      row = [
        {
          check: 'dkim-rotation',
          status: 'pass',
          detail: `${pending?.selector ?? step.keyId} is now the signing key`,
        },
      ];
    }
    return row;
  }

  async function checkOne(id: string, domain: string) {
    const rotation = await advanceRotation(id, domain);
    const { mailerIp, heloHostname } = deps.identity;
    if (mailerIp === undefined) {
      logger.warn(
        { event: 'domain.check_skipped', domain },
        'MAILER_PUBLIC_IP is not set: skipping the DNS checks',
      );
      return;
    }
    const identity: MailerIdentity = { mailerIp, heloHostname };
    await deps.domains.check(domain, identity, rotation);
  }

  return {
    async domainCheck(domainId?: string): Promise<void> {
      if (domainId === undefined) {
        for (const { id, domain } of await repository.listDomains()) await checkOne(id, domain);
        return;
      }
      const domain = await repository.findDomainName(domainId);
      if (domain === null) return;
      await checkOne(domainId, domain);
    },

    async blocklistCheck(): Promise<void> {
      const ip = deps.identity.mailerIp;
      if (ip === undefined) {
        logger.warn({ event: 'blocklist.check_skipped' }, 'MAILER_PUBLIC_IP is not set: skipping');
        return;
      }
      for (const { id, domain } of await repository.listDomains()) {
        const results = await checkBlocklists({ ip, domain }, deps.resolveA, {
          dqsKey: deps.dqsKey,
        });
        await repository.saveDomainChecks(id, blocklistChecks(results), deps.now(), 'blocklist');
        const listed = results.filter((result) => result.status === 'listed');
        if (listed.length > 0) {
          logger.warn(
            { event: 'blocklist.listed', domain, zones: listed.map((result) => result.zone) },
            'Sending IP or domain is on a blocklist',
          );
        }
      }
    },
  };
}

export type DomainJobs = ReturnType<typeof createDomainJobs>;
