# Fermy

An AI-first research and inference lab. One public application, one repository, one public origin.

**Status: native multimodal Studio implementation — engineering preview, not a public-launch release.** Authentication, account API keys, metered generation, image/audio/video workspaces, private artifacts, job queue, gallery, prompt vault, settings, MCP, admin reports and approved model lifecycle are implemented. See [Studio migration and acceptance matrix](docs/studio-migration.md) for remaining real-host and functional verification.

## Architecture (decided)

- **Node.js 24 / TypeScript / NestJS 12 + Fastify:** one modular monolith for public pages, account/session management, API, Studio, admin, and all business rules.
- **Handlebars + native CSS + small vanilla JS modules:** server-rendered homepage, research, dashboard, Studio and admin. No SPA/server duplication, React, Django, or separate frontend repository. Keep the original Studio UI and interaction patterns when porting.
- **PostgreSQL 17:** account ownership, hashed keys and sessions, queue, provenance, usage and logs. SQL migrations; no runtime schema mutation.
- **Isolated inference:** the same Node image also runs a durable job dispatcher. Python (e.g. PyTorch/Diffusers) and native model runners are private providers behind typed capability-specific contracts. No public Python API, no Python frontend. Start only providers you need.
- **Deployment:** Docker Compose, one public port behind a TLS reverse proxy/Cloudflare; no Redis or Kubernetes requirement.

```
Browser (Fermy pages + /studio, session cookie)
External clients (Bearer API key)
             │
             ▼
   NestJS / v1 (same application services)
  Auth + ownership → metering → typed modules
             │
        PostgreSQL ← job runner → private inference provider
             │
      /admin reports
```

## Public interface

Website: `/`, `/blog`, `/blog/:slug`, `/docs`, `/docs/openapi.json`, `/docs/swagger`, `/signup`, `/login`, `/dashboard`, `/studio`, `/admin`, `/health`.

The developer reference at `/docs` is generated from the live OpenAPI document, with searchable operations, request fields, response definitions and copyable cURL, JavaScript and Python examples. Interactive Swagger remains at `/docs/swagger`.

API uses **/v1 directly**, no additional /api prefix. All non-docs API operations require a valid API key or first-party user session. Session writes require same-origin checks.

| Endpoint | v0.1 |
|---|---|
| GET /v1/generation/models | Model catalog |
| POST /v1/generation/image/flux-2 | Submit typed image generation job, HTTP 202 |
| POST /v1/generation/image/mflux-flux2 | Upstream mflux FLUX.2 text-to-image (opt-in) |
| POST /v1/generation/video/:model | LTX text/image-to-video and FFmpeg editing (opt-in) |
| POST /v1/generation/audio/:model | Kokoro, Qwen3-TTS, Whisper, Parakeet, Stable Audio and FFmpeg (opt-in) |
| GET, POST /v1/generation/assets | List and upload private source media |
| GET, DELETE /v1/generation/assets/:id | Download or delete an owned asset |
| POST /v1/generation/assets/from-job/:id | Reuse a generated output as an asset |
| POST /v1/generation/audio/macos-speech | Submit speech job (opt-in private macOS provider) |
| GET /v1/generation/jobs | Account jobs |
| GET /v1/generation/jobs/:id | Job status |
| GET /v1/generation/jobs/:id/output | Owner-only PNG output |
| POST /v1/generation/jobs/:id/cancel, /retry, /dismiss | Waiting-job cancellation, retry and archive failed/cancelled jobs |
| POST /v1/generation/jobs/reorder | Reorder own waiting jobs without jumping other accounts |
| GET /v1/generation/gallery | Latest 200 generated images |
| PATCH /v1/generation/gallery/:id | Favorites, tags, collections |
| DELETE /v1/generation/gallery/:id | Remove image output; preserve inference usage |
| GET, POST /v1/generation/prompts | Account-owned prompt vault |
| PATCH, DELETE /v1/generation/prompts/:id | Edit or remove a saved prompt |
| GET /v1/generation/statistics | Account-level model/status summaries |
| POST /v1/decision/is-spam | Explicit heuristic demonstration, not a trained model |
| GET /v1/data/whiskys/scotland | Empty curated dataset until sourced |

Reserve additional models under generation routes and reserve `/v1/generation/text/:model` for real capability modules. Do not publish placeholder endpoints returning invented data. Model IDs identify capabilities and not arbitrary command names; maintain a validated model registry. No unversioned legacy public API.

## Run locally

Requirements: Node 24.x, npm, PostgreSQL 17 or Docker Compose.

```sh
cp .env.example .env
docker compose up --build
```

Open http://localhost:3000. Sign up, then create an API key in Account. The key is displayed once. To grant administrator privileges locally, explicitly run:

```sh
docker compose exec app npm run admin:grant -- admin@example.test
```

To run directly with an isolated local PostgreSQL database, set DATABASE_URL, PUBLIC_ORIGIN and SIGNUP_ENABLED in your shell, then:

```sh
npm ci
npm run build
npm run migrate
npm start
```

The site runs without model weights. No model is advertised as available when no provider is configured. Configure a private inference host according to [worker instructions](workers/python/README.md); then run `docker compose --profile inference up --build`. **Never expose the provider port publicly.** Do not use the sample DB password in production. GPU model tests are separate from CI.

### API examples

```sh
export FERMY_KEY='your-key'
curl -H "Authorization: Bearer $FERMY_KEY" http://localhost:3000/v1/generation/models
curl -X POST http://localhost:3000/v1/generation/image/flux-2 \
  -H "Authorization: Bearer $FERMY_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: my-job-001" \
  -d '{"prompt":"An observatory at dusk","width":768,"height":768,"steps":4}'
# Poll /v1/generation/jobs/<id>, then download /output.
```

## Monetization from day one

Calls are free, not unmetered. Each /v1 request gets a persistent admission row and request ID before execution; authorization attribution and eventual status/latency are recorded. No secrets or request bodies in request logs. Studio requests carry the authenticated account exactly like API-key requests. Job completion and an immutable usage record are written atomically. Price version is `free-v1`, charge zero, with outcome, elapsed wall-clock ms, output count and pixel-steps; these measurements are not certified GPU-time or cost. The admin sees endpoint counts, errors, incomplete calls, unique users, latency, model usage and paginated, filterable request logs. Polling and downloading are HTTP requests, not new generations.

Billing must use an idempotent usage ledger and versioned price snapshots, not count all HTTP requests as inference. A provider may later report measured tokens, audio/video seconds, GPU milliseconds and other modality-specific units. Historical free jobs remain free. See [metering contract](docs/metering.md).

## Agent / human workflow

1. Read [AGENTS.md](AGENTS.md), identify the relevant skill and read its SKILL.md. Read the relevant module and its tests before changing code.
2. Define the smallest complete change and its contract: route/schema, principal and ownership, meter, storage, model capability, error behavior. For Studio, consult [migration/feature parity](docs/studio-migration.md).
3. Implement module/service first, then controller, then front; business rules must never live in the browser or provider.
4. Add migration only when necessary; add unit/contract and real-PostgreSQL e2e tests, including cross-account denials and usage records. Preserve existing versioned contracts.
5. Run `npm test`, `npm run test:e2e` against a disposable migrated PostgreSQL database named with a _test suffix, and Python checks if affected. Never run against production. CI checks both build and integration.
6. Review diff, verify documentation/OpenAPI, update parity matrix, commit small changes. Use a feature branch, PR and green CI. Do not deploy or merge without authorization.

## Release gates

[Migration and acceptance matrix](docs/studio-migration.md) is the definition of done for Studio. Before a public launch: verify remaining legacy workflows and real model execution, private artifact storage and retention, model-license and safety review, authentication lifecycle (verification/recovery), stronger abuse controls and load tests, log retention/access review, provider GPU acceptance, backups/restore and operational monitoring. The current bounded PNG result storage in PostgreSQL is intentionally temporary; use private file/object storage before serving substantial media. See [architecture](docs/architecture.md).
