---
name: api-module
description: Design or change a versioned Fermy API endpoint, DTO, policy or persistence.
---
1. Read the matching controller, service, DTO and tests. Specify request/response, method, permissions and error codes.
2. Use explicit Nest modules, DTO validation, OpenAPI decorators and parameterized SQL. Preserve canonical routes.
3. Use the central session/API-key guard. Scope every owned record by account, even in nested joins and artifact reads. No trust in supplied account IDs.
4. Make admission and usage idempotent/transactional where side effects occur. Log normalized route, method, identity, status, duration; never full body, key or query secrets.
5. Test success, invalid payload, wrong account, revoked key, session CSRF, failures, retries and meter rows. Update README and test fixtures.
