# Fermy agent instructions

- Read README and the applicable skill in `.agents/skills/` before editing. Read the actual code/tests; don't infer behavior from names.
- One NestJS public app, server-rendered Handlebars/CSS/JS, PostgreSQL, private inference workers. No separate SPA, Django, duplicate public API or provider-owned business logic.
- Routes: `/v1/generation/{image,audio,video,text}/:model`, `/v1/decision/:operation`, `/v1/data/:dataset/...`. Existing Studio is ported to `/studio` with **functional and visual parity**, not embedded unchanged or flattened into a demo.
- Centralize identity and owner checks; use same API/services for Studio and external clients. Session writes require same-origin verification. Never expose foreign jobs/assets, raw keys, credentials, provider internals or arbitrary command flags.
- Meter every API request and every actual inference independently; atomic, idempotent usage; free price snapshot now, no charges. Never log secrets or raw sensitive bodies.
- Explicit DTOs, parameterized SQL, forward migrations, small modules. Preserve compatibility; update OpenAPI and documentation.
- Run build, unit tests and isolated PostgreSQL e2e; add negative auth/ownership/metering tests. No live inference, production data, credentials, deployment or merge without authorization.
- Work on small branches; report tests run, failures, tradeoffs and remaining work. Follow the parity checklist; do not claim complete migration until all items are verified.

Skills: [API](.agents/skills/api-module/SKILL.md), [inference](.agents/skills/inference-provider/SKILL.md), [embedded frontend](.agents/skills/embedded-front/SKILL.md), [verification](.agents/skills/verification/SKILL.md).
