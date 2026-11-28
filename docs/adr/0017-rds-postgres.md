# 0017. Amazon RDS for PostgreSQL, backed up twice a month

- Status: Accepted
- Date: 2026-11-28

## Context

Production Postgres was Neon's free plan. In November 2026 the project went over Neon's free
quota: the database refused connections (`exceeded the quota`), the site returned 500s, and the
nightly backup failed every night from Nov 19. The app already runs on one EC2 instance in
`us-east-2`, managed by one CloudFormation stack.

## Decision

- Postgres moves to one Amazon RDS instance in the same stack: `db.t4g.micro`, PostgreSQL 18
  (Neon's major version), 20 GB gp3, encrypted, single-AZ, deletion protection, a final snapshot
  on delete or replacement.
- The database is private. Its security group admits only the app instance's security group; it
  has no public address.
- RDS generates the password and keeps it in Secrets Manager, so it never passes through
  CloudFormation. The owner copies it into the `DATABASE_URL` parameter.
- The app verifies the server certificate (`sslmode=verify-full`; node-postgres treats `require`
  as `verify-full` anyway). `deploy.sh` downloads AWS's RDS CA bundle and the containers trust it
  through `NODE_EXTRA_CA_CERTS`. Migrations use `sslmode=require`, the strongest mode Prisma's
  migration engine accepts.
- **Backups run twice a month** (1st and 15th), at the owner's request: no daily backups. RDS
  automatic backups are off (`BackupRetentionPeriod` 0). Because GitHub's runners can't reach a
  private database, the Backup workflow runs `infra/aws/backup.sh` on the instance through SSM,
  as deploys do. The output is unchanged: an encrypted `pg_dump` in the backup bucket, outside AWS.
  Its settings live under `/schedulr/backup/` in Parameter Store, away from the app's `.env`.

## Consequences

- No more quota cut-offs; the database costs about $15 a month.
- Up to two weeks of data can be lost if the database is lost. Setting `DbBackupRetentionDays`
  to 1–35 turns RDS daily backups and point-in-time restore back on without other changes.
- The database can be reached only from the instance (Session Manager), which also applies to
  manual restores.
- Backups are no longer attached to GitHub runs; the bucket is the only copy.
- Updating the stack to add the database can also replace the instance if a newer Amazon Linux
  image exists (see the template's header note).
