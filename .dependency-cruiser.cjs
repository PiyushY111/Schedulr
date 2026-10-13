/**
 * Architecture boundaries (docs/BUILD_PLAN.md "Structure rules").
 * Later phases extend these rules in the milestone that needs the change;
 * see .claude/implementation-plan/phase-1/m03-git-hooks-and-boundaries.md.
 */
const DB = '^(server/db/|@scheduler/db$|@prisma/client$|node_modules/(@prisma/client|\\.prisma)/)';

/** Deployable apps; every other folder under client/, server/ and shared/ is a package. */
const APP = '^(client/(web|embed)|server/(api|worker|mailer))/';

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'packages-not-import-apps',
      comment: 'Apps depend on packages, never the reverse.',
      severity: 'error',
      from: { path: '^(client|server|shared)/', pathNot: APP },
      to: { path: APP },
    },
    {
      name: 'apps-not-import-apps',
      comment: 'Apps share code only through packages.',
      severity: 'error',
      from: { path: '^((client/(web|embed)|server/(api|worker|mailer)))/' },
      to: { path: APP, pathNot: '^$1/' },
    },
    {
      name: 'scheduling-no-io',
      comment: 'server/scheduling is pure: no network, disk, database, queue or HTTP framework.',
      severity: 'error',
      from: { path: '^server/scheduling/' },
      to: {
        path: [
          '^(node:)?(fs|fs/promises|net|http|https|http2|dns|child_process|worker_threads|dgram|tls)$',
          DB,
          '(^|node_modules/)(ioredis|bullmq|express)(/|$)',
        ],
      },
    },
    {
      name: 'custom-templates-pure',
      comment:
        'Phase 10 M1: the custom-template renderer is pure (no I/O, Prisma, Express or React); React Email wraps its output elsewhere.',
      severity: 'error',
      from: { path: '^server/email-engine/src/custom-templates/' },
      to: {
        path: [
          '^(node:)?(fs|fs/promises|net|http|https|http2|dns|child_process|worker_threads|dgram|tls)$',
          DB,
          '(^|node_modules/)(ioredis|bullmq|express|react|react-dom|@react-email/[^/]+)(/|$)',
          '^server/email-templates/',
        ],
      },
    },
    {
      name: 'api-no-mail-adapters',
      comment:
        'server/api queues email; only the worker sends it. The API may use the MailerPort types, never an adapter.',
      severity: 'error',
      from: { path: '^server/api/' },
      to: { path: '^server/email-engine/src/adapters/' },
    },
    {
      name: 'mail-protocol-libs-confined',
      comment:
        'Phase 7: no code path sends mail except server/mailer. SMTP/DKIM libraries are allowed only there and in the engine MIME builder (and in tests, for fake servers).',
      severity: 'error',
      from: {
        pathNot: [
          '^server/mailer/',
          '^server/email-engine/src/mime/',
          '^shared/testing/',
          '(^|/)__tests__/',
          '\\.test\\.tsx?$',
        ],
      },
      to: { path: '(^|node_modules/)(nodemailer|smtp-server|mailauth)(/|$)' },
    },
    {
      name: 'web-no-node-crypto',
      comment:
        'The token cipher (@scheduler/shared/crypto) is Node-only and holds the key handling; the browser never needs it.',
      severity: 'error',
      from: { path: '^client/web/' },
      to: { path: '^shared/shared/src/crypto/' },
    },
    {
      name: 'only-repositories-use-db',
      comment: 'Repositories are the only Prisma callers.',
      severity: 'error',
      from: {
        pathNot: [
          '^(client/(web|embed)|server/(api|worker|mailer))/src/.*repository\\.ts$',
          '^(client/(web|embed)|server/(api|worker|mailer))/src/lib/db\\.ts$',
          // Maps Prisma/Postgres errors for repositories (reads error types only).
          '^server/api/src/lib/db-errors\\.ts$',
          '^server/worker/src/.*dead-letter[^/]*\\.ts$',
          // Phase 7 D2 (.claude/implementation-plan/phase-7/README.md): the engine's EmailStore
          // implementation; engine logic depends only on the port (rule email-engine-store-isolated).
          '^server/email-engine/src/store/',
          '^server/db/',
          '^shared/testing/',
          // tests set up and inspect data directly
          '(^|/)__tests__/',
          '\\.test\\.tsx?$',
        ],
      },
      to: { path: DB },
    },
    {
      name: 'email-engine-store-isolated',
      comment:
        'Phase 7 D2: only composition roots (deps.ts / main.ts of an app) wire the Prisma EmailStore; engine logic uses the EmailStore port.',
      severity: 'error',
      from: {
        pathNot: [
          '^server/email-engine/src/store/',
          '^server/(api|worker|mailer)/src/(deps|main)\\.ts$',
          '(^|/)__tests__/',
          '\\.test\\.tsx?$',
        ],
      },
      to: { path: '^server/email-engine/src/store/' },
    },
    {
      name: 'no-circular',
      severity: 'error',
      // Prisma's generated client has internal cycles; it is not our code.
      from: { pathNot: '^server/db/src/generated/' },
      to: { circular: true },
    },
    {
      name: 'not-to-unresolvable',
      comment: 'Every import must resolve (catches undeclared workspace dependencies).',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'no-orphans',
      severity: 'warn',
      from: {
        orphan: true,
        pathNot: [
          // presets are consumed through package.json "exports", not imports
          '^shared/config/',
          '(^|/)public/',
          '(^|/)src/index\\.ts$',
          '\\.d\\.ts$',
          '\\.(test|spec)\\.tsx?$',
          '(^|/)[^/]+\\.config\\.[cm]?[jt]s$',
        ],
      },
      to: {},
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)(\\.claude|dist|coverage|\\.turbo)/' },
    tsPreCompilationDeps: true,
    combinedDependencies: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json'],
      mainFields: ['module', 'main', 'types'],
    },
    reporterOptions: { text: { highlightFocused: true } },
  },
};
