# Foundation acceptance

**PASS: local engineering foundation. NOT a public production release.**

Verified locally:
- Node 24 / TypeScript 6 build.
- Five unit tests (passwords, API secrets, decision baseline, DTO limits, rejected invalid worker result).
- PostgreSQL 17.12 disposable integration suite: two migrations and repeat application; sign-up/login session, CSRF check, Studio access, API key creation/revocation, cross-account job/artifact/key denials, decision/data responses, idempotent submission, mocked provider completion, zero-priced unique usage row, API and session request attribution, anonymous failure logging, admin denial and filtered reports, logout.
- Python adapter syntax compilation. No model weights or GPU execution; mock PNG transport is not inference evidence.
- OpenAPI JSON, docs, login, homepage, blog and article rendering, Studio login redirect via Fastify injection.

Not verified: Docker/Compose runtime deployment (Docker unavailable locally), hardware inference, full Studio parity, production load/security audit, CI run on GitHub. Source has a provisional text-to-image screen, draft provider, demonstrative spam heuristic and unpopulated whisky data. Follow the migration and release gates in the README. No deployment or live service calls.
