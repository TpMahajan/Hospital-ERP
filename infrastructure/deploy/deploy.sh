#!/usr/bin/env bash
# Deploy (or roll back) the application stack on a Docker host.
#
#   deploy.sh <image-tag>        deploy that release; if it does not become healthy and pass the smoke
#                                test, automatically restore the previously running release
#   deploy.sh --rollback         switch back to the release recorded as "previous"
#
# A failed deploy NEVER leaves the host on the bad release: the script exits non-zero (so CI fails)
# AFTER restoring the last good one. State lives in $DEPLOY_DIR/.deploy/{current,previous}.
#
# Environment:
#   DEPLOY_DIR      default /opt/hospital-erp (contains docker-compose.prod.yml and the env file)
#   COMPOSE_FILES   colon-separated compose files (default docker-compose.prod.yml)
#   ENV_FILE        API env file path (default $DEPLOY_DIR/api.env)
#   API_IMAGE / WEB_IMAGE   registry paths without tag (required)
#   WEB_PORT        default 8080
#   HEALTH_TIMEOUT  seconds to wait for healthy containers (default 120)
#   SECRETS_ID      optional AWS Secrets Manager secret id; when set, the API env file is rendered from it
#                   (host needs the AWS CLI + an instance role). Otherwise ENV_FILE must already exist.
#   SKIP_PULL=1     use locally available images (rehearsals)
set -euo pipefail

DEPLOY_DIR="${DEPLOY_DIR:-/opt/hospital-erp}"
COMPOSE_FILES="${COMPOSE_FILES:-docker-compose.prod.yml}"
ENV_FILE="${ENV_FILE:-$DEPLOY_DIR/api.env}"
WEB_PORT="${WEB_PORT:-8080}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-120}"
STATE_DIR="$DEPLOY_DIR/.deploy"
: "${API_IMAGE:?API_IMAGE is required}" "${WEB_IMAGE:?WEB_IMAGE is required}"
export API_IMAGE WEB_IMAGE ENV_FILE WEB_PORT

mkdir -p "$STATE_DIR"
cd "$DEPLOY_DIR"

# Secrets are fetched at deploy time and written 0600; they never pass through git, CI logs or images.
if [[ -n "${SECRETS_ID:-}" ]]; then
  (umask 077 && aws secretsmanager get-secret-value --secret-id "$SECRETS_ID" \
    --query SecretString --output text >"$ENV_FILE.tmp" && mv "$ENV_FILE.tmp" "$ENV_FILE")
fi
[[ -f "$ENV_FILE" ]] || { echo "env file $ENV_FILE not found (set SECRETS_ID or provision it)" >&2; exit 1; }

compose() {
  local args=() f
  IFS=':' read -ra files <<<"$COMPOSE_FILES"
  for f in "${files[@]}"; do args+=(-f "$f"); done
  docker compose "${args[@]}" "$@"
}

log() { printf '[deploy %s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }

wait_healthy() {
  local deadline=$((SECONDS + HEALTH_TIMEOUT)) svc status
  for svc in api web; do
    while :; do
      status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' \
        "$(compose ps -q "$svc" 2>/dev/null | head -n1)" 2>/dev/null || echo missing)"
      [[ "$status" == "healthy" ]] && break
      if ((SECONDS >= deadline)); then
        log "service '$svc' not healthy after ${HEALTH_TIMEOUT}s (status: $status)"
        return 1
      fi
      sleep 2
    done
  done
}

smoke() {
  local url="http://127.0.0.1:${WEB_PORT}" script="$DEPLOY_DIR/smoke.mjs"
  [[ -f "$script" ]] || { log "smoke.mjs not found at $script"; return 1; }
  if command -v node >/dev/null 2>&1; then
    SMOKE_TIMEOUT_MS=30000 node "$script" "$url" --edge
  else
    docker run --rm --network host -e SMOKE_TIMEOUT_MS=30000 -v "$script:/smoke.mjs:ro" \
      node:24-alpine node /smoke.mjs "$url" --edge
  fi
}

release() { # <tag>
  export IMAGE_TAG="$1"
  log "starting release $IMAGE_TAG"
  if [[ "${SKIP_PULL:-0}" != "1" ]]; then compose pull; fi
  compose up -d --remove-orphans
}

rollback_to() { # <tag> <reason>
  log "ROLLING BACK to $1 ($2)"
  release "$1"
  if wait_healthy; then
    log "rollback complete; $1 is serving traffic"
  else
    log "ROLLBACK FAILED — manual intervention required (release $1 unhealthy)"
  fi
}

current="$(cat "$STATE_DIR/current" 2>/dev/null || true)"
previous="$(cat "$STATE_DIR/previous" 2>/dev/null || true)"

if [[ "${1:-}" == "--rollback" ]]; then
  [[ -n "$previous" ]] || { log "no previous release recorded"; exit 1; }
  release "$previous"
  wait_healthy && smoke
  echo "$current" >"$STATE_DIR/previous"
  echo "$previous" >"$STATE_DIR/current"
  log "now running $previous"
  exit 0
fi

new="${1:?usage: deploy.sh <image-tag> | --rollback}"

if release "$new" && wait_healthy && smoke; then
  [[ -n "$current" && "$current" != "$new" ]] && echo "$current" >"$STATE_DIR/previous"
  echo "$new" >"$STATE_DIR/current"
  log "release $new is live (previous: ${current:-none})"
  exit 0
fi

log "release $new FAILED"
compose logs --tail 40 api 2>/dev/null || true
if [[ -n "$current" ]]; then
  rollback_to "$current" "release $new failed health/smoke checks"
else
  log "no previous release to fall back to; stopping the failed release"
  compose down || true
fi
exit 1
