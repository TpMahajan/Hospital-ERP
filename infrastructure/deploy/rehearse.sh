#!/usr/bin/env bash
# Local rehearsal of deploy.sh INCLUDING the automatic-rollback path, using throwaway containers.
#   1. deploy a healthy release            → must succeed
#   2. deploy a release whose API crashes  → must FAIL and roll back to the healthy one
#   3. verify the healthy release is still serving
# Requires the images built locally:   docker build -f Backend/Dockerfile -t hospital-erp-api:local .
#                                      docker build -f Frontend/Web/Dockerfile -t hospital-erp-web:local .
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$(mktemp -d)"
export DEPLOY_DIR="$WORK" WEB_PORT=18080 SKIP_PULL=1 HEALTH_TIMEOUT=90
export API_IMAGE=rehearsal-api WEB_IMAGE=rehearsal-web
export COMPOSE_FILES="docker-compose.prod.yml:docker-compose.rehearsal.yml"
export COMPOSE_PROJECT_NAME=hospital-erp-rehearsal
export ENV_FILE="$WORK/api.env"

cleanup() { (cd "$WORK" && IMAGE_TAG=good docker compose -f docker-compose.prod.yml -f docker-compose.rehearsal.yml down -v >/dev/null 2>&1) || true; rm -rf "$WORK"; }
trap cleanup EXIT

cp "$ROOT/infrastructure/deploy/docker-compose.prod.yml" "$ROOT/infrastructure/deploy/rehearsal/docker-compose.rehearsal.yml" "$ROOT/scripts/smoke.mjs" "$WORK/"
cat >"$WORK/api.env" <<ENV
APP_ENV=development
LOG_LEVEL=warn
MONGODB_URI=mongodb://mongo:27017/rehearsal
MONGODB_TRANSACTIONS_ENABLED=false
JWT_ACCESS_SECRET=$(openssl rand -base64 48 | tr -d '\n')
CORS_ALLOWED_ORIGINS=http://localhost:18080
COOKIE_SECURE=false
PASSWORD_SCRYPT_N=16384
STORAGE_PROVIDER=memory
ENV

# Good release = the real images. Bad release = same API image but the process crashes at start.
docker tag hospital-erp-api:local rehearsal-api:good
docker tag hospital-erp-web:local rehearsal-web:good
docker tag hospital-erp-web:local rehearsal-web:bad
printf 'FROM hospital-erp-api:local\nCMD ["node","-e","process.exit(1)"]\n' | docker build -q -t rehearsal-api:bad - >/dev/null

echo "== 1. deploying a healthy release"
"$ROOT/infrastructure/deploy/deploy.sh" good
test "$(cat "$WORK/.deploy/current")" = "good"

echo; echo "== 2. deploying a broken release (expecting failure + automatic rollback)"
if "$ROOT/infrastructure/deploy/deploy.sh" bad; then echo "FAIL: broken release was accepted"; exit 1; fi
test "$(cat "$WORK/.deploy/current")" = "good" || { echo "FAIL: state moved to the bad release"; exit 1; }

echo; echo "== 3. verifying the healthy release is serving after rollback"
node "$ROOT/scripts/smoke.mjs" "http://127.0.0.1:18080" --edge
echo; echo "REHEARSAL PASSED: failed deploy was rejected and rolled back to the last good release"
