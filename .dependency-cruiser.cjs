/**
 * Architecture boundaries (docs/architecture/overview.md "Rules the code follows").
 * Later phases extend these rules in the milestone that needs the change;
 * see .claude/implementation-plan/phase-1/m03-git-hooks-and-boundaries.md.
 */
const DB =
  '^(packages/db/|@scheduler/db$|@prisma/client$|node_modules/(@prisma/client|\\.prisma)/)';

/** Deployable apps live in apps/; everything under packages/ is a library. */
const APP = '^apps/';

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'packages-not-import-apps',
      comment: 'Apps depend on packages, never the reverse.',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: APP },
    },
    {
      name: 'apps-not-import-apps',
      comment: 'Apps share code only through packages.',
      severity: 'error',
      from: { path: '^(apps/[^/]+)/' },
      to: { path: APP, pathNot: '^$1/' },
    },
    {
      name: 'scheduling-no-io',
      comment: 'packages/scheduling is pure: no network, disk, database, queue or HTTP framework.',
      severity: 'error',
      from: { path: '^packages/scheduling/' },
      to: {
        path: [
          '^(node:)?(fs|fs/promises|net|http|https|http2|dns|child_process|worker_threads|dgram|tls)$',
          DB,
          '(^|node_modules/)(ioredis|bullmq|express)(/|$)',
        ],
      },
    },
    {
      name: 'routing-no-io',
      comment:
        'packages/routing is pure (Phase 13 D9): no I/O, no database, no other workspace package.',
      severity: 'error',
      from: { path: '^packages/routing/src/' },
      to: {
        path: [
          '^(node:)?(fs|fs/promises|net|http|https|http2|dns|child_process|worker_threads|dgram|tls)$',
          DB,
          '(^|node_modules/)(ioredis|bullmq|express)(/|$)',
          '^packages/(?!routing/)',
        ],
      },
    },
    {
      name: 'custom-templates-pure',
      comment:
        'Phase 10 M1: the custom-template renderer is pure (no I/O, Prisma, Express or React); React Email wraps its output elsewhere.',
      severity: 'error',
      from: { path: '^packages/email-engine/src/custom-templates/' },
      to: {
        path: [
          '^(node:)?(fs|fs/promises|net|http|https|http2|dns|child_process|worker_threads|dgram|tls)$',
          DB,
          '(^|node_modules/)(ioredis|bullmq|express|react|react-dom|@react-email/[^/]+)(/|$)',
          '^packages/email-templates/',
        ],
      },
    },
    {
      name: 'api-no-mail-adapters',
      comment:
        'apps/api queues email; only the worker sends it. The API may use the MailerPort types, never an adapter.',
      severity: 'error',
      from: { path: '^apps/api/' },
      to: { path: '^packages/email-engine/src/adapters/' },
    },
    {
      name: 'mail-protocol-libs-confined',
      comment:
        'Phase 7: no code path sends mail except apps/mailer. SMTP/DKIM libraries are allowed only there and in the engine MIME builder (and in tests, for fake servers).',
      severity: 'error',
      from: {
        pathNot: [
          '^apps/mailer/',
          '^packages/email-engine/src/mime/',
          '^packages/testing/',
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
      from: { path: '^apps/web/' },
      to: { path: '^packages/shared/src/crypto/' },
    },
    {
      name: 'only-repositories-use-db',
      comment: 'Repositories are the only Prisma callers.',
      severity: 'error',
      from: {
        pathNot: [
          '^apps/[^/]+/src/.*repository\\.ts$',
          '^apps/[^/]+/src/lib/db\\.ts$',
          // Maps Prisma/Postgres errors for repositories (reads error types only).
          '^apps/api/src/lib/db-errors\\.ts$',
          '^apps/worker/src/.*dead-letter[^/]*\\.ts$',
          // Phase 7 D2 (.claude/implementation-plan/phase-7/README.md): the engine's EmailStore
          // implementation; engine logic depends only on the port (rule email-engine-store-isolated).
          '^packages/email-engine/src/store/',
          '^packages/db/',
          '^packages/testing/',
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
          '^packages/email-engine/src/store/',
          '^apps/(api|worker|mailer)/src/(deps|main)\\.ts$',
          '(^|/)__tests__/',
          '\\.test\\.tsx?$',
        ],
      },
      to: { path: '^packages/email-engine/src/store/' },
    },
    {
      name: 'no-circular',
      severity: 'error',
      // Prisma's generated client has internal cycles; it is not our code.
      from: { pathNot: '^packages/db/src/generated/' },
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
          '^packages/config/',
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
