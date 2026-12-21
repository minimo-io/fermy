# Upstream Studio UI reference — not a runtime

This is the exact HTML/CSS/JavaScript extracted from the raw Python PAGE template in minimo-io/image-gen's studio.py at revision f10191c04073be8c39f0497c97d8b80117925f88, blob 549b46587031bd62a4a41f4e00b4c28ca6fc9cbc.

It is deliberately outside public/ and views/, never served by Fermy or included in the Docker image. Do not run it against Fermy as-is: it depends on the original unauthenticated /api routes.

Use it to port the original layout, controls, interactions and client-side state to the authenticated same-origin Fermy client. Split the template into accessible views and static assets; adapt requests to versioned APIs. Follow docs/studio-migration.md for feature parity and safe replacements for local-only operations. The upstream design and license/notices are preserved alongside this snapshot.
