---
name: embedded-front
description: Port Local Image Studio or implement a Fermy server-rendered embedded frontend.
---
1. Read docs/studio-migration.md and the referenced upstream UI/workflows. Preserve upstream Studio behavior and design; only adapt platform-specific concerns such as sign-in, identity and public routing.
2. Serve Handlebars templates and static CSS/native JS from NestJS, one origin. Keep client state local to presentation. No separate Django/React app, no legacy backend proxy.
3. Use Fermy /v1 endpoints with same-origin session authentication. Do not put API/admin/provider credentials in browser storage, files or client bundles.
4. Escape untrusted text, sanitize rendered Markdown, keep media ownership server-side. Keep free/paid state and quota decisions on server.
5. Verify all affected interactions at desktop/mobile sizes, keyboard flows, errors, progress, and visual parity against upstream. Update feature parity status only from observed tests.
