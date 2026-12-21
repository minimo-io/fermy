# Architecture decision: Fermy modular monolith

The lab prioritizes simple deploys and agent-readable modules. NestJS 12 + Fastify owns public HTTP, rendering and product logic. Separate private inference processes are justified by accelerator libraries and resource isolation, not by a second web application. Go/Rust remain possible native provider implementations when a measurable need exists; they are not platform dependencies. Django would create a redundant rendering/auth stack because Local Image Studio already uses HTML/JS.

## Boundaries

- `auth/`: identity, sessions, keys, role-based access. No anonymous or global Studio account.
- `generation/`: DTO, model capability, admission, job lifecycle and output access. Runner shares DB and sends validated private requests. Providers have no account/DB authority.
- `decision/`: synchronous operation services; future classification uses the same provider boundary if necessary.
- `data/`: curated data with provenance, pagination, and documented licenses.
- `metering/`: request admission/response accounting. Keep execution usage distinct from request logs.
- `web/`: view controllers only; should not hold model, pricing or queue logic. As reporting grows, extract Admin/Reports module.
- `views/`, `public/`: same-origin rendering, UI assets and browser request adapters.
- `workers/`: optional private inference adapters; never public.

PostgreSQL is the only required persistence/infrastructure service at v0.1. Queue claim uses row locks, max active and daily admission bounds. Stale leases fail, never silently retry unknown outcomes. Current model catalog and provider support are deliberately small. Storage, quota scheduling, full parity, billing and public launch protections are tracked follow-ups.

## Web style
Minimal monochrome, monospace, restrained transitions, accessible contrast and keyboard focus. Homepage, blog and docs share navigation. Original Studio is the UI reference for Studio specifically; reuse its existing functional layouts rather than imposing the general marketing page on it.
