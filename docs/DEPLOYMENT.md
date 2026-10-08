# Deployment & Delivery

What is **verified** vs **not yet exercised** is called out explicitly — the pipeline files are real and
validated, but they have not been run against a real GitHub organization or AWS account (none exists yet).

## 1. Topology (initial, cost-aware — Tech Stack §17)

```
Route 53 ─► ALB (TLS, HSTS, health checks) ─► EC2 host (Docker)
                                                ├─ web  (nginx, non-root, :8080)  ──proxy /api,/socket.io──┐
                                                └─ api  (Node, non-root, :4000, loopback only) ◄───────────┘
                                                      │
              MongoDB (managed, private) ◄────────────┤   S3 (IAM role, no keys)   ElastiCache Redis (optional)
```

Single host + Docker Compose is the deliberate starting point (no Kubernetes; Project Context §19). The same images
move unchanged to ECS/Fargate later — only `infrastructure/deploy` would change. Trade-offs of a single host (brief
unavailability while containers are recreated; no horizontal scale) are listed in §7.

MongoDB and Redis are **not** part of the application stack in staging/production: they are managed per environment.
(`docker-compose.yml` at the repo root is the **development** stack only.)

## 2. Environments

| Environment | Trigger                             | Approval                                                    | Data                                  |
| ----------- | ----------------------------------- | ----------------------------------------------------------- | ------------------------------------- |
| development | automatic after `main` is published | none                                                        | demo seed allowed                     |
| staging     | manual `Deploy` workflow            | none required (recommended: 1 reviewer)                     | production-like, no real patient data |
| production  | manual `Deploy` workflow            | **GitHub Environment "production" with required reviewers** | real data; demo seed refused          |

Configuration per environment: `docs/ENVIRONMENT.md`. Each environment has its **own** MongoDB database, S3 bucket, JWT secret and credentials.

## 3. Pipeline (Phase 0 brief §14 mapped to workflows)

```
Install → Lint → Test → Build → Docker build → Security checks → Deploy → Health check → Smoke → (Rollback on failure)
```

| Stage            | Where                                                                               | What                                                                                                                                                             |
| ---------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Install          | `ci.yml` (every job)                                                                | `npm ci` (lockfile-exact)                                                                                                                                        |
| Lint             | `lint`                                                                              | ESLint + Prettier; **generated docs must be fresh** (`docs:rbac:check`)                                                                                          |
| Test             | `api`, `web`, `mobile`                                                              | API+shared against a real **MongoDB replica set** and **Redis**; web unit/integration; `flutter analyze` + `flutter test`                                        |
| Build            | `web`                                                                               | production bundle (artifact kept 7 days)                                                                                                                         |
| Docker build     | `docker`                                                                            | API and web images (buildx, layer cache)                                                                                                                         |
| Security         | `security`, `docker`                                                                | `npm audit` (high+), secret scan (built-in + gitleaks over history), **Trivy** image scan (fails on fixable HIGH/CRITICAL), non-root assertion                   |
| Deploy rehearsal | `docker`                                                                            | `infrastructure/deploy/rehearse.sh`: healthy deploy → _deliberately broken_ deploy → **automatic rollback** → verify                                             |
| Publish          | `publish.yml`                                                                       | After CI succeeds on `main`: push images tagged with the **full commit SHA** to GHCR (never a floating `latest`)                                                 |
| Deploy           | `deploy.yml`                                                                        | Ships compose + `deploy.sh` + `smoke.mjs`, runs `deploy.sh <sha>` on the host                                                                                    |
| Health check     | `deploy.sh`                                                                         | Waits for `api` and `web` container health (liveness checks)                                                                                                     |
| Smoke            | `deploy.sh` (on host) and `deploy.yml` (from the runner against the **public URL**) | `scripts/smoke.mjs`: SPA shell, `/api/v1`, unauthenticated request is `401`, optional login → `/auth/me` → logout with a dedicated least-privilege smoke account |
| Rollback         | `deploy.sh`                                                                         | See §5                                                                                                                                                           |

Unit/integration test split: `npm run test:unit` (no database needed) vs `npm test` (needs MongoDB; live Redis/S3 tests
auto-enable with `TEST_REDIS_URL` / `TEST_S3_*`).

## 4. First-time host setup (runbook)

1. **AWS**: VPC with private subnets for MongoDB/Redis; ALB (HTTPS listener, ACM certificate, HSTS response header,
   target group → host `:8080`, health check path **`/healthz`** (web) — idle timeout 60 s is fine, the API keep-alive is
   65 s); security group: host accepts `:8080` only from the ALB.
2. **IAM instance role**: S3 access limited to `arn:aws:s3:::BUCKET/hospitals/*`; `secretsmanager:GetSecretValue` for the API
   secret; CloudWatch Logs write. No static AWS keys on the host.
3. **S3 bucket / MongoDB / Redis**: provisioned per `docs/SECURITY.md` §9.
4. **Secrets Manager**: one secret per environment holding the API env as `KEY=value` lines (see `docs/ENVIRONMENT.md`).
   Example keys for staging/production: `APP_ENV`, `MONGODB_URI`, `JWT_ACCESS_SECRET`, `CORS_ALLOWED_ORIGINS=https://…`,
   `STORAGE_PROVIDER=s3`, `S3_BUCKET`, `S3_REGION`, `REDIS_*` (if used), `TRUST_PROXY=2`. The API refuses to start with an
   insecure staging/production configuration.
5. **Host**: Docker + Compose plugin, AWS CLI, a deploy user, `/opt/hospital-erp`, `docker login ghcr.io` with a read-only token,
   the CloudWatch agent (or the `awslogs` driver) shipping `json-file` logs.
6. **GitHub**: Environments `development` / `staging` / `production` with _vars_ `DEPLOY_HOST`, `DEPLOY_USER`,
   `DEPLOY_KNOWN_HOSTS` (pinned host key), `DEPLOY_DIR`, `PUBLIC_URL`, `SECRETS_ID` and _secrets_ `DEPLOY_SSH_KEY`,
   optional `SMOKE_EMAIL` / `SMOKE_PASSWORD`; **required reviewers on `production`**.
7. **One-time database prep** (from a machine with network access to the DB, using that environment's env): `npm run db:indexes`
   then `npm run seed` (production: set `SEED_SUPERADMIN_*`, **not** `SEED_DEMO_DATA`). Log in once and change the bootstrap
   password (the account is forced to).

## 5. Release, rollback and what "failure" means

`infrastructure/deploy/deploy.sh <sha>` on the host:

1. (optional) render the API env file from Secrets Manager (`SECRETS_ID`, mode 0600).
2. `compose pull` → `compose up -d` with `IMAGE_TAG=<sha>`.
3. Wait until `api` **and** `web` are healthy (default 120 s).
4. Run `smoke.mjs` against the local web port (`--edge`).
5. **Success** → record `current=<sha>`, `previous=<old>`. **Any failure** → restore the previous release, wait for it to
   be healthy, print the failing API's recent logs, and **exit non-zero** so the CI job fails. A failed deploy never
   silently replaces a healthy production version (Tech Stack §16); if there is no previous release the failed one is stopped.

Manual rollback: run `Deploy` with `action = rollback` (or `deploy.sh --rollback` on the host) — switches to the recorded
`previous` release.

**Database compatibility:** rollback only works if schema changes are backward compatible (expand → migrate → contract,
`docs/DATABASE_GUIDELINES.md` §6). Never ship a release that makes the previous image unusable without an explicit,
reviewed rollback plan.

**Verified (2026-10-03):** `rehearse.sh` was executed locally with throwaway containers — good release deployed; a release
whose API crashes at start was **rejected**, the host **returned to the good release automatically**, and the smoke test
passed afterwards. The same rehearsal runs on every CI build.

## 6. Local container run (full stack)

```bash
npm run setup:env                                  # once: generates a local .env
docker compose --profile app up --build -d         # mongo + api + web → http://localhost:8080
npm run seed                                       # (against the compose mongo: set MONGODB_URI accordingly)
node scripts/smoke.mjs http://localhost:8080 --edge
docker compose --profile app down
```

## 7. Known limitations (honest list)

- **Pipelines unexecuted on GitHub/AWS.** YAML parses and every step's logic was run locally where possible
  (tests, builds, scans, smoke, deploy+rollback rehearsal), but the first real run will need environment setup (§4) and
  may need small fixes. Treat the first staging deploy as the integration test of the pipeline itself.
- **Single host:** recreating containers causes a short interruption per release (seconds); no blue/green. A failed
  release is also briefly live before rollback. Zero-downtime strategies: BL-D-16.
- **Realtime scaling:** one API instance only until the Socket.IO Redis adapter is configured (BL-D-10).
- **Backups, alarms, dashboards, log shipping** are infrastructure tasks documented here but not provisioned by this repo.
- **Mobile release** (signing, store submission, CI build of IPA/AAB) is out of Phase 0 scope (BL-D-19). Debug APK, release
  APK and an iOS simulator build were built locally.
- **Image provenance** (SBOM, signing with cosign) not yet added.

## Web delivery: compression and caching (BL-D-50)

The web image's nginx (`infrastructure/docker/nginx.conf.template`) gzips static assets and `/api` JSON responses, except
`/api/v1/auth/*` (token-bearing bodies are never compressed). Hashed `/assets/*` stay `immutable`; `index.html` stays `no-cache`.
Verified in the runtime image: the main script is 119 kB on the wire (367 kB raw), a 250-row JSON body 2.2 kB (32.7 kB raw). The
production build still emits source maps (BL-D-51).
