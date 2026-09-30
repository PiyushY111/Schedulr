/**
 * Architecture boundaries (docs/BUILD_PLAN.md "Structure rules").
 * Later phases extend these rules in the milestone that needs the change;
 * see .claude/implementation-plan/phase-1/m03-git-hooks-and-boundaries.md.
 */
const DB =
  '^(packages/db/|@scheduler/db$|@prisma/client$|node_modules/(@prisma/client|\\.prisma)/)';

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'packages-not-import-apps',
      comment: 'Apps depend on packages, never the reverse.',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: '^apps/' },
    },
    {
      name: 'apps-not-import-apps',
      comment: 'Apps share code only through packages.',
      severity: 'error',
      from: { path: '^apps/([^/]+)/' },
      to: { path: '^apps/', pathNot: '^apps/$1/' },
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
      name: 'api-no-mail-adapters',
      comment:
        'apps/api queues email; only the worker sends it. The API may use the MailerPort types, never an adapter.',
      severity: 'error',
      from: { path: '^apps/api/' },
      to: { path: '^packages/email-engine/src/adapters/' },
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
