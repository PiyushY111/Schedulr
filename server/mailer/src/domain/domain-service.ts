import { randomUUID } from 'node:crypto';

import {
  buildDnsRecords,
  checkDomain,
  checkMtaSts,
  checkTlsRpt,
  reportAddresses,
} from '@scheduler/email-engine';
import type {
  CheckResult,
  DkimKeyToCheck,
  DmarcPolicy,
  DnsRecord,
  DnsResolve,
} from '@scheduler/email-engine';
import type { TokenCipher } from '@scheduler/shared/crypto';

import { dkimKeyAad } from '../dkim/key-cache';
import type { DkimKey } from '../dkim/sign';
import type { DomainDetails, MailerRepository, StoredDomainChecks } from '../repository';

import { ed25519PublicKey } from './dkim-keys';
import type { GeneratedDkimKeys } from './dkim-keys';
import { createSpfEvaluator, dkimSelfTest } from './live-checks';

export class DomainExistsError extends Error {
  override readonly name = 'DomainExistsError';
  constructor(domain: string) {
    super(`${domain} is already set up. Use domain:records to print its DNS records again.`);
  }
}

export class DomainNotFoundError extends Error {
  override readonly name = 'DomainNotFoundError';
  constructor(domain: string) {
    super(`${domain} is not set up. Run domain:add ${domain} first.`);
  }
}

export class DomainInputError extends Error {
  override readonly name = 'DomainInputError';
}

export interface AddDomainInput {
  domain: string;
  /** Default `s<year>a`. */
  selector?: string | undefined;
  /** Default `bounce.<domain>`. */
  returnPathDomain?: string | undefined;
  ed25519: boolean;
  isDefault: boolean;
}

/** Where the mailer sends from: env MAILER_PUBLIC_IP / MAILER_HELO_HOSTNAME or CLI flags. */
export interface MailerIdentity {
  mailerIp: string;
  heloHostname: string;
}

export interface RecordOptions extends MailerIdentity {
  /** Default `dmarc@<domain>`. */
  dmarcRua?: string | undefined;
  dmarcPolicy?: DmarcPolicy | undefined;
}

export interface DomainServiceDeps {
  repository: Pick<
    MailerRepository,
    'findDomainDetails' | 'createDomain' | 'saveDomainChecks' | 'listDkimKeys'
  >;
  cipher: Pick<TokenCipher, 'encrypt' | 'decrypt'>;
  now: () => number;
  generateKeys: (options: { ed25519: boolean }) => GeneratedDkimKeys;
  resolve: DnsResolve;
  /** Phase 10 M9: when set, `check` adds MTA-STS (policy fetched over HTTPS) and TLS-RPT. */
  fetchPolicy?: ((domain: string) => Promise<string>) | undefined;
}

const DAY_MS = 86_400_000;
const HOSTNAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const SELECTOR = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

function hostname(value: string, what: string): string {
  const host = value.trim().toLowerCase().replace(/\.$/, '');
  if (!HOSTNAME.test(host)) throw new DomainInputError(`Not a valid ${what}: ${value}`);
  return host;
}

function selector(value: string): string {
  if (!SELECTOR.test(value)) throw new DomainInputError(`Not a valid DKIM selector: ${value}`);
  return value;
}

const utcYear = (now: number) =>
  new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: 'UTC' }).format(now);

/** `domain:add`, `domain:records`, `domain:check` (Phase 7 M8). */
export function createDomainService(deps: DomainServiceDeps) {
  const { repository, cipher } = deps;

  async function load(domain: string): Promise<DomainDetails> {
    const host = hostname(domain, 'domain');
    const details = await repository.findDomainDetails(host);
    if (details === null) throw new DomainNotFoundError(host);
    return details;
  }

  function decryptEd25519(details: DomainDetails): string | null {
    const { ed25519Selector, encryptedEd25519Key } = details;
    if (ed25519Selector === null || encryptedEd25519Key === null) return null;
    return cipher.decrypt(encryptedEd25519Key, dkimKeyAad(details.id, ed25519Selector));
  }

  function signingKeys(details: DomainDetails): DkimKey[] {
    const rsa: DkimKey = {
      domain: details.domain,
      selector: details.dkimSelector,
      privateKey: cipher.decrypt(
        details.encryptedDkimKey,
        dkimKeyAad(details.id, details.dkimSelector),
      ),
      algorithm: 'rsa-sha256',
    };
    const ed = decryptEd25519(details);
    if (ed === null || details.ed25519Selector === null) return [rsa];
    return [
      rsa,
      {
        domain: details.domain,
        selector: details.ed25519Selector,
        privateKey: ed,
        algorithm: 'ed25519-sha256',
      },
    ];
  }

  function publishedKeys(details: DomainDetails) {
    const ed = decryptEd25519(details);
    return {
      dkim: { selector: details.dkimSelector, publicKey: details.dkimPublicKey },
      ed25519:
        ed === null || details.ed25519Selector === null
          ? undefined
          : { selector: details.ed25519Selector, publicKey: ed25519PublicKey(ed) },
    };
  }

  return {
    async addDomain(input: AddDomainInput): Promise<DomainDetails> {
      const domain = hostname(input.domain, 'domain');
      const year = utcYear(deps.now());
      const rsaSelector = selector(input.selector ?? `s${year}a`);
      const edSelector = input.ed25519 ? `s${year}e` : null;
      const returnPathDomain = hostname(
        input.returnPathDomain ?? `bounce.${domain}`,
        'return-path domain',
      );
      if ((await repository.findDomainDetails(domain)) !== null) {
        throw new DomainExistsError(domain);
      }

      const id = randomUUID();
      const keys = deps.generateKeys({ ed25519: input.ed25519 });
      const created = await repository.createDomain({
        id,
        domain,
        returnPathDomain,
        dkimSelector: rsaSelector,
        encryptedDkimKey: cipher.encrypt(keys.rsa.privateKey, dkimKeyAad(id, rsaSelector)),
        dkimPublicKey: keys.rsa.publicKey,
        ed25519Selector: keys.ed25519 === undefined ? null : edSelector,
        encryptedEd25519Key:
          keys.ed25519 === undefined || edSelector === null
            ? null
            : cipher.encrypt(keys.ed25519.privateKey, dkimKeyAad(id, edSelector)),
        isDefault: input.isDefault,
        warmupStartedAt: deps.now(),
      });
      // Lost a race with a concurrent add: the other key is the one that stays.
      if (created === null) throw new DomainExistsError(domain);
      return created;
    },

    async recordsFor(domain: string, options: RecordOptions): Promise<DnsRecord[]> {
      const details = await load(domain);
      const reports = reportAddresses(details.returnPathDomain);
      const pending = (await repository.listDkimKeys(details.id)).find(
        (key) => key.status === 'PENDING_DNS',
      );
      return buildDnsRecords({
        domain: details.domain,
        returnPathDomain: details.returnPathDomain,
        mailerIp: options.mailerIp,
        mailerHost: hostname(options.heloHostname, 'mailer host'),
        ...publishedKeys(details),
        dmarcRua: options.dmarcRua ?? reports.dmarcRua,
        tlsRptRua: reports.tlsRptRua,
        ...(options.dmarcPolicy === undefined ? {} : { dmarcPolicy: options.dmarcPolicy }),
        ...(pending === undefined
          ? {}
          : { pendingDkim: { selector: pending.selector, publicKey: pending.publicKey } }),
        ...(details.mtaStsPolicyId === null || details.mtaStsMx.length === 0
          ? {}
          : { mtaSts: { policyId: details.mtaStsPolicyId } }),
      });
    },

    /**
     * Every DNS check plus a live DKIM self-test; saved to EmailDomain.checks together with
     * `extra` rows (M9: the rotation status). Blocklist entries stay as they are.
     */
    async check(
      domain: string,
      identity: MailerIdentity,
      extra: readonly CheckResult[] = [],
    ): Promise<CheckResult[]> {
      const details = await load(domain);
      const now = deps.now();
      const published = publishedKeys(details);
      const dkimKeys: DkimKeyToCheck[] = [
        { ...published.dkim, label: 'dkim' },
        ...(published.ed25519 === undefined
          ? []
          : [{ ...published.ed25519, label: 'dkim-ed25519' as const }]),
      ];
      const since = details.warmupStartedAt ?? details.createdAt;
      const checkDeps = { resolve: deps.resolve, evaluateSpf: createSpfEvaluator(deps.resolve) };
      const results = [
        ...(await checkDomain(
          {
            domain: details.domain,
            returnPathDomain: details.returnPathDomain,
            mailerIp: identity.mailerIp,
            heloHostname: identity.heloHostname,
            dkimKeys,
            domainAgeDays: Math.floor((now - since) / DAY_MS),
            dmarcRua: reportAddresses(details.returnPathDomain).dmarcRua,
          },
          checkDeps,
        )),
        await dkimSelfTest({ keys: signingKeys(details), resolve: deps.resolve, now }),
        ...(deps.fetchPolicy === undefined
          ? []
          : [
              await checkMtaSts(details.domain, { ...checkDeps, fetchPolicy: deps.fetchPolicy }),
              await checkTlsRpt(details.domain, checkDeps),
            ]),
        ...extra,
      ];
      const stored: StoredDomainChecks = Object.fromEntries(
        results.map(({ check, status, detail }) => [check, { status, detail }]),
      );
      await repository.saveDomainChecks(details.id, stored, now);
      return results;
    },
  };
}

export type DomainService = ReturnType<typeof createDomainService>;
