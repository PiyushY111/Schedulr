#!/bin/sh
# Runs on the EC2 instance (as root, through SSM Run Command from .github/workflows/backup.yml):
#   backup.sh <region> <postgres major version>
# pg_dump of the RDS database → gzip → AES-256 (passphrase only the owner holds) → the backup
# bucket (Backblaze B2 or Cloudflare R2), as db/scheduler-YYYYMMDD.dump.gz.enc.
# Restore: docs/deployment/production.md#restore
#
# Its settings are SSM parameters under /schedulr/backup/ (deploy.sh never reads that path, so
# none of them reach the app containers): DATABASE_URL, PASSPHRASE, STORAGE_ENDPOINT,
# STORAGE_REGION, STORAGE_BUCKET, STORAGE_ACCESS_KEY_ID, STORAGE_SECRET_ACCESS_KEY.
set -eu
umask 077

REGION=$1
PG_MAJOR=$2
PARAM_PATH=/schedulr/backup/
RDS_CA=/opt/schedulr/rds-ca.pem
# Not /tmp: on Amazon Linux 2023 that is RAM (tmpfs), and a dump can be larger than free memory.
WORK=$(mktemp -d /var/tmp/schedulr-backup.XXXXXX)
trap 'rm -rf "$WORK"' EXIT
cd "$WORK"

# Same quoting rule as deploy.sh: values are single-quoted, so a value containing a single quote
# or a line break is refused rather than mangled.
# (Assigned first: `set -e` sees a failed lookup here, but not inside `eval "$(…)"`.)
settings=$(aws ssm get-parameters-by-path --region "$REGION" --path "$PARAM_PATH" \
  --with-decryption --output json \
  | python3 -c '
import json, sys
prefix = sys.argv[1]
required = ["DATABASE_URL", "PASSPHRASE", "STORAGE_ENDPOINT", "STORAGE_REGION", "STORAGE_BUCKET",
            "STORAGE_ACCESS_KEY_ID", "STORAGE_SECRET_ACCESS_KEY"]
values = {p["Name"][len(prefix):]: p["Value"] for p in json.load(sys.stdin)["Parameters"]}
missing = [name for name in required if not values.get(name)]
if missing:
    sys.exit(f"missing parameters under {prefix}: {missing}")
for name in required:
    value = values[name]
    if "'"'"'" in value or "\n" in value:
        sys.exit(f"{name}: single quotes and line breaks are not supported")
    print(f"BACKUP_{name}='"'"'{value}'"'"'")
' "$PARAM_PATH")
eval "$settings"
unset settings

test -s "$RDS_CA" || { echo "missing ${RDS_CA}: run a deploy first" >&2; exit 1; }

FILE="scheduler-$(date -u +%Y%m%d).dump.gz.enc"

# The URL and passphrase travel in the environment, never on a command line (visible in `ps`).
# PGSSLROOTCERT makes libpq check the server's certificate against the RDS CAs.
DATABASE_URL=$BACKUP_DATABASE_URL docker run --rm -e DATABASE_URL \
  -e PGSSLROOTCERT=/rds-ca.pem -v "${RDS_CA}:/rds-ca.pem:ro" \
  "postgres:${PG_MAJOR}-alpine" \
  sh -c 'pg_dump --format=custom --no-owner --no-privileges "$DATABASE_URL"' > scheduler.dump
test -s scheduler.dump
ls -lh scheduler.dump

gzip -9 scheduler.dump
PASSPHRASE=$BACKUP_PASSPHRASE openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt \
  -in scheduler.dump.gz -out "$FILE" -pass env:PASSPHRASE
rm scheduler.dump.gz

# The bucket key applies to this one command only; other aws calls keep the instance role.
# B2 and R2 reject the extra checksums newer AWS CLIs send by default.
AWS_ACCESS_KEY_ID=$BACKUP_STORAGE_ACCESS_KEY_ID \
AWS_SECRET_ACCESS_KEY=$BACKUP_STORAGE_SECRET_ACCESS_KEY \
AWS_DEFAULT_REGION=$BACKUP_STORAGE_REGION \
AWS_REQUEST_CHECKSUM_CALCULATION=when_required \
AWS_RESPONSE_CHECKSUM_VALIDATION=when_required \
  aws s3 cp "$FILE" "s3://${BACKUP_STORAGE_BUCKET}/db/${FILE}" \
  --endpoint-url "$BACKUP_STORAGE_ENDPOINT" --no-progress

echo "backed up db/${FILE} ($(du -h "$FILE" | cut -f1))"
