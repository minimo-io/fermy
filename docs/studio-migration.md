# Studio port — mandatory feature parity

Upstream: [minimo-io/image-gen](https://github.com/minimo-io/image-gen), reference revision `f10191c04073be8c39f0497c97d8b80117925f88` (initial port); parity rescan at `f3c293303ec0ad722a1e29dc7d1fe266882c7c86`. Its README, AGENTS.md, DESIGN.md, studio.py, studio_db.py, runners and tests are the port reference. Respect upstream license and third-party notices on actual source import. Keep the upstream repo unchanged. The exact extracted PAGE template, design and license/notices are stored at studio/upstream-reference/ for the port; they are not served or run.

**Goal:** same Studio experience and features, hosted at Fermy /studio, authenticated and account-isolated, fully powered by Fermy API. No iframe/proxy of the old Python HTTP server. No new Django or SPA. The Studio is a native Fermy template with monochrome styling and a shared API.

## Port sequence

1. Inventory upstream HTML/JS/CSS in studio.py PAGE; split into reusable template and static files, retain layouts, controls, dialogs, gallery and keyboard/mobile interactions. Audit client-side HTML sinks and external asset provenance. Preserve design reference and original license.
2. Enumerate all upstream API routes and payloads, create typed Fermy contracts and migrations for each capability. Implement endpoints first and adapt each original fetch call to canonical paths. Remove obsolete local host/admin operations from the ordinary user surface; replace with role-appropriate hosted behavior, not silent removal.
3. Reuse existing model implementations as isolated providers; validate model capability, exact checkpoint, license and backend (sd.cpp, mflux, Qwen etc.). Keep provider configuration/runners server-side. Source/upstream model variants map to immutable Fermy model IDs; `mflux-flux2` is a candidate provider for `flux-2`, not identical to every FLUX.2 checkpoint.
4. Port SQLite metadata to PostgreSQL, with explicit owner assignment and migration dry-run/import verification. Never assign all legacy data to a shared user or expose local filesystem paths. Move media to owner-checked private storage. Build tenant-aware job/asset/gallery/prompt/settings APIs and browser integration.
5. Run existing upstream behavior tests as parity scenarios plus Fermy auth/ownership/rate/ledger tests. Run real GPU model acceptance, visual/mobile review and admin metering checks.

## Mapping (canonical API contract proposal; only checked items implemented)

| Upstream | Fermy | Status |
|---|---|---|
| Model catalog, help | /v1/generation/models | implemented; host-dependent weights |
| Image, audio, video generation | /v1/generation/{modality}/{model} | implemented adapters; hardware acceptance pending |
| Job status and estimates | /v1/generation/jobs, /models/:model/estimate | implemented |
| Queue cancel, reorder, retry, dismiss | /v1/generation/jobs | implemented |
| Generation references | /v1/generation/jobs/:id/references | implemented |
| Gallery, favorites, downloads | /v1/generation/gallery | implemented |
| Assets | /v1/generation/assets | implemented |
| Prompt vault | /v1/generation/prompts | implemented |
| Settings, visibility | /v1/generation/settings | implemented; browser, provisioned Telegram and email |
| Sensitive media lock/unlock | /v1/generation/sensitive | implemented |
| WebP utility | /studio tools | browser batch conversion and ZIP implemented |
| Agent interface | /v1/mcp | implemented |
| System/storage | /v1/generation/admin/runtime | admin status and opt-in managed checkpoint installation/deletion |

Map legacy `w/h` to `width/height`, prompt/steps/seed to validated DTO. Expose typed per-model knobs only as supported. Reject arbitrary `extra` command-line arguments and client HF tokens; those are unacceptable on the hosted public API. Translate feature semantics, not insecure implementation details. For image editing, store validated owner-scoped asset IDs and links to generated results rather than accepting arbitrary paths or unbounded base64 in a job request.

## Acceptance matrix (not yet passed)

- [ ] All licensed/supported upstream models and variants, defaults, dimensions, seed behavior, reference conditioning and editing.
- [ ] Model catalog visibility, capabilities, storage/configuration, help and provenance. Hosted admin permissions replace local machine control.
- [ ] Live generation progress/logs, persistent queue, estimates, cancel active/waiting, reorder, retry with lower memory, dismiss and failed-job recovery; account-level limits and safe concurrency.
- [ ] Gallery, previews, downloads, thumbnails, fullscreen, favorites, tags, collections, search/filters, variant grouping/comparison, safe bulk cleanup and media access controls.
- [ ] Asset upload/store/delete, reusable references, tombstone/provenance, prompt vault and drafts; selected references restored safely.
- [ ] WebP conversion limits, source support, batch ZIP/report; mini apps, light/dark/system themes.
- [ ] Notifications (Telegram/email) scoped to account with protected credentials, safe delivery and quota.
- [ ] Settings and permissions, sensitive-media reveal/lock/filter restrictions, private output URLs.
- [ ] Original visual/functional parity desktop and mobile, keyboard access, responsive controls, error feedback.
- [ ] Legacy DB/data migration with explicit owner assignment, backups, idempotence and counts; no exposure across accounts.
- [ ] Every public generator has identical API operation through bearer key and Studio session; account attribution and job usage exactly once.
- [ ] All upstream parity scenarios pass plus Fermy security, metering, abuse, fault/lease and real-GPU acceptance.

This checklist must stay current. Do not call the port complete on the basis of a running placeholder Studio or a green unit test suite.

### First functional workspace port
Implemented in NestJS: gallery listing and image details; prompt/model/date/tag/collection/favorite filters; metadata editing, favorite protection, private PNG download and deletion retaining the usage ledger; account-scoped saved prompts; waiting-job cancellation, failed/cancelled retry (including reduced dimensions), dismissal and account model statistics. The Studio uses the same authenticated metered API as external users. New endpoints are in the OpenAPI document. This is a partial port of the image workspace, not a parity release. Active inference cancellation, provider progress, reference assets, audio/video, editing, additional models, and the remaining checklist are outstanding. Gallery currently shows the latest 200 successful images.

Waiting jobs can also be reordered within an account's existing queue slots; this preserves the shared queue's cross-account scheduling. Saved prompts support editing as well as creation and deletion.

The audio workspace now supports the upstream macOS Speech text-to-speech workflow through the same durable Fermy queue and private Python adapter. Audio playback/download and a private audio library use owner-checked outputs; duration is metered. This engine is disabled until explicitly configured and real-host tested. Other audio workflows and video remain pending.

The upstream mflux FLUX.2 text-to-image engine is also available as a separately configured model ID with its original defaults. It is disabled until private host acceptance; reference conditioning is not yet implemented.

### Multimodal port
Added private media uploads, generated-output import, asset reuse, mflux reference conditioning/editing, the upstream Kokoro/Qwen3/Parakeet/Whisper/Stable Audio/LTX/FFmpeg workflows, audio/video playback, transcripts, image variant grouping, bulk deletion with favorite protection, and local WebP conversion. The worker tracks execution progress and supports cancellation of active child processes. Video duration is independently metered. Limit constraints: 20 MiB per source asset, 40 MiB total references, 100 MiB library per account, bounded output; WebP conversion runs in the browser (individual downloads). The private model catalog is opt-in and requires host-specific validation before enabling. The full parity matrix is not yet certified.

### Hosted preferences and image engines
Added account-persisted theme and model visibility, browser notifications, featured images, bulk deletion, download counts, historical throughput estimates and 15-minute per-credential sensitive-media unlocks requiring the account password. Sensitive output and reference reads are gated and job/gallery input metadata is redacted while locked. Added standard FLUX.3/mflux, FLUX.1, Qwen and MOSS engine adapters with typed reference, CFG, negative prompt and offload options where applicable. Safety-bypass/sexual-content-specific upstream checkpoints and automatic LoRA triggers are not distributed. Install reviewed weights on the private host. Full GPU acceptance remains separate from CI.

### Agent interface
The stateless JSON-RPC MCP endpoint is `POST /v1/mcp`. Use the account API key as a Bearer token. It supports initialize, ping, tools/list and tools/call. It uses the same validated, metered queue, ownership and sensitive-media checks as the REST API. Job reference listing and downloads use private owner-scoped asset routes. The browser does not require MCP or a separate server.

WebP utility now supports a batch ZIP download and per-file/total result reporting, with bounded input/output and no upload of private images to the server.

Admin runtime status is available in Studio settings for administrator sessions only. It reports private runtime platform, available scratch disk, active jobs and configured local checkpoints without exposing filesystem paths or credentials. Model installation/deletion is optional and limited to operator-approved managed checkpoints.

Telegram and email completion/cancellation/failure notifications are queued durably by PostgreSQL and delivered by the existing runner. An operator must provision verified destinations in the private `STUDIO_NOTIFICATION_RECIPIENTS` JSON map, keyed by account UUID, e.g. `{"account-uuid":{"telegram":"verified-chat-id","email":"verified@example.com"}}`. Configure the server-owned Telegram bot token and/or Mailgun domain/key/from in the environment. Users can opt in, test provisioned channels (once per five minutes), and view their delivery history. No user-supplied destination, external URL, credentials, prompts, or images are sent from the public API. Failed or ambiguous deliveries stay failed rather than risking duplicate outbound messages. Real external delivery requires deployment credentials; CI uses mocked delivery.

Administrator checkpoint installation and deletion are available for explicitly approved managed models. The private inference worker requires a dedicated directory and fixed server-side repository and revision configuration; the browser never supplies a path or repository. A busy runtime leaves pending jobs queued. See the private runtime README for configuration. Real checkpoint downloads and GPU/model acceptance remain deployment-specific.

### Offline legacy library migration

Run `npm run build` and all database migrations, back up both the legacy SQLite DB/output directory and the destination PostgreSQL database, then run:
```sh
node scripts/import-studio.mjs /path/to/studio.sqlite /path/to/outputs /path/to/owner-map.json legacy-studio
```
The map must explicitly associate every legacy user ID with an existing Fermy account UUID (including the legacy local user). The command is a transactional dry run by default. Add `--apply` only after verifying counts. Keep the same namespace and mapping for safe reruns. The source is read-only; image, reference, prompt, gallery flags, and hidden-model metadata are imported, and previous usage is not billed as Fermy inference. The importer reports missing/unsupported reference links; invalid file signature, checksum, missing media or wrong account mapping aborts the transaction. Original generation-run failures, media sidecars outside the SQLite image library and provider credentials are not imported. Provision external notification destinations separately. No production data was supplied or imported as part of this repository migration.

Gallery comparison supports two to four selected unlocked images, source provenance is visible in image details, and source assets now have persistent per-account favorites with delete protection and a favorites filter. The offline importer preserves original source-asset favorites.

### Additional parity pass
The image generation dialog remains open on submission and shows actual queue/running/completed states, elapsed time, bounded provider step counters (indeterminate when unavailable), cancel/retry, waiting queue ordering and result preview/download. Image drafts are account-scoped, not browser storage; saving while sensitive media is revealed is disabled. Model search/capabilities, aspect presets, collection-at-admission, saved-prompt selection, upload and ordered reference thumbnails are available. WebP can consume uploads, owned gallery outputs and media-library assets, skip larger conversions, include a ZIP report, and use the bounded private Pillow converter for true lossless or auto mode. Native mflux FLUX.2 image-to-image now uses the upstream two-argument `--image PATH STRENGTH` syntax; the macOS profile lists local model IDs and checkpoint paths. Referenced asset deletion now preserves its owner-scoped provenance, clears the bytes and shows an unavailable reference in history. No real-hardware claims are made from simulated queue fixtures. New generated images now include a bounded WebP thumbnail, with legacy full-image fallback; the mini-app launcher includes secure sign-out as its hosted screen-lock equivalent. Remaining checks include legacy thumbnail backfill, full upstream mobile/desktop and real-model acceptance.

### Hosted workflow implementation pass (upstream f3c2933)
- Generation: 256–2048 dimensions, 1–200 steps, capability-specific CFG/negative prompt/offload; aspect plus resolution presets; persisted actual random seeds with idempotency preserved; model-specific strength/CFG/offload defaults; real private-worker readiness, model-family filters, model details, managed install action and user hide controls. Waiting queue cap includes the active job; usage remains recorded.
- Gallery: normalized prompt/model variants, multi-select and explicit favorite deletion opt-in, image information and source/derived-image navigation, edit-model chooser, direct WebP conversion and shortcut actions.
- Media: unified selectable preview drawer (uploaded assets, generated results, device files), ordered image references, audio/video source and soundtrack selection, multi-upload and media filters, range playback. Successful generated audio/video is inserted into the account asset library in the same transaction as completion/metering.
- Run: result/settings snapshot, bounded structured execution events, copy log, lower-memory retry and modality-specific job panels and summaries. Raw private worker stderr is intentionally not exposed to API users.
- Conversion: progress count and ZIP/report for batch WebP. Browser limits match upstream 20 MiB inputs, 40 MP per image, 80 MP per batch and 64 MiB total converted output. Browser capture fixture exercises image info, edit chooser, media picker and resolution.
- Runtime acceptance remains separate: real Apple Silicon models/commands must be exercised on the inference host. Sensitive drafts remain protected; Telegram image notifications are opt-in, restricted to non-sensitive successful outputs and operator-provisioned destinations; runtime install is operator-approved and Studio lock signs out. No exact visual parity or real model acceptance is claimed by a compile or fixture test.

**Remaining parity distinctions:** The upstream explicitly modified FLUX.1, MOSS and Qwen checkpoints are not guaranteed to be identical to the operator-selected generic Fermy checkpoint families. Fermy does not expose arbitrary runtime command flags or raw provider logs. Actual checkpoint-specific output parity, mobile/desktop visual acceptance, and hardware execution remain unverified.
