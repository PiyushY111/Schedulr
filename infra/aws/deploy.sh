#!/bin/sh
# Runs on the EC2 instance (as root, through SSM Run Command from .github/workflows/deploy.yml):
#   deploy.sh <registry> <image tag> <region>
# 1. writes /opt/schedulr/.env from SSM Parameter Store (/schedulr/production/<NAME> → NAME=…);
# 2. pulls both images for the tag and starts the stack. Compose runs `migrate` first and starts
#    the apps only if it succeeds; a failed migration leaves the running containers alone.
# Rollback: run the Deploy workflow by hand with an older commit (docs/deployment/production.md).
set -eu
# .env holds secrets: never readable by anyone else, not even while it is being written.
umask 077

REGISTRY=$1
TAG=$2
REGION=$3
PARAM_PATH=/schedulr/production/
DIR=/opt/schedulr

cd "$DIR"

# Single-quoted values are taken literally by Compose (no `$` interpolation); a value that itself
# contains a single quote or a line break could not be written that way, so it is refused.
aws ssm get-parameters-by-path --region "$REGION" --path "$PARAM_PATH" --recursive \
  --with-decryption --output json \
  | python3 -c '
import json, sys
prefix = sys.argv[1]
params = json.load(sys.stdin)["Parameters"]
if not params:
    sys.exit(f"no parameters under {prefix}")
for p in sorted(params, key=lambda p: p["Name"]):
    name, value = p["Name"][len(prefix):], p["Value"]
    if "'"'"'" in value or "\n" in value:
        sys.exit(f"{name}: single quotes and line breaks are not supported")
    print(f"{name}='"'"'{value}'"'"'")
' "$PARAM_PATH" > .env.next
printf "REGISTRY=%s\nIMAGE_TAG=%s\n" "$REGISTRY" "$TAG" >> .env.next
mv .env.next .env

# The RDS certificate authorities. node-postgres checks the database's certificate (sslmode
# verify-full), and RDS certificates are not signed by a CA Node trusts out of the box. Refreshed
# on every deploy; an existing copy is kept if AWS can't be reached.
RDS_CA_URL=https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
if curl -fsSL --max-time 30 -o rds-ca.pem.next "$RDS_CA_URL" \
  && grep -q 'BEGIN CERTIFICATE' rds-ca.pem.next; then
  chmod 644 rds-ca.pem.next && mv rds-ca.pem.next rds-ca.pem
else
  rm -f rds-ca.pem.next
  test -s rds-ca.pem || { echo "could not download ${RDS_CA_URL}" >&2; exit 1; }
  echo "kept the existing rds-ca.pem (download failed)" >&2
fi

aws ecr get-login-password --region "$REGION" \
  | docker login --username AWS --password-stdin "$REGISTRY"

docker compose pull --quiet
# Blocks until `migrate` has succeeded and the api is healthy (caddy depends on both).
docker compose up --detach --remove-orphans
docker compose ps

# Old images: a rollback pulls its tag from ECR again.
docker image prune --all --force --filter "until=24h" > /dev/null
echo "deployed ${TAG}"
