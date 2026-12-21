---
name: verification
description: Test or review changes and prepare a release candidate.
---
1. Use a disposable database and isolated worktree/port; do not modify a shared server or production.
2. Run npm ci, npm test, migrations twice (idempotence), npm run test:e2e against isolated PostgreSQL. Fail CI if required tests are absent or skipped.
3. Verify ownership on every read/write, revoked/invalid keys, CSRF, admin checks, error records and idempotency. Check response and logs for secret leakage.
4. For inference test worker transport with mocks; real model benchmarks separate and only with authorized hardware/config.
5. Review OpenAPI and docs, review diffs, update parity checklist, state PASS/FAIL and exactly what was tested. Do not claim successful deployment or GPU inference without evidence.
