# Metering contract and future billing

**Free initially; every API call is accounted for.** Two distinct records:

| Record | Granularity | Purpose |
|---|---|---|
| api_requests | one per /v1 request admitted by the app | observability, traffic, attribution, errors, quotas; requests including polls and downloads |
| inference_usage | one per terminal generation job | actual execution outcome, model/modality, elapsed wall time, output count, pixel-steps, price snapshot |

Each request gets a server-generated UUID returned in X-Request-ID. Account ID and API key ID (not value) or session auth kind are attached. Unknown paths use /v1/[unmatched]; never record arbitrary path/query secrets. Responses update status and elapsed time. Admission fails closed if DB is unavailable; such infrastructure-level failures cannot be durably logged to that same unavailable DB, and a crash after admission may leave an incomplete row. Monitor and reconcile incomplete rows. Edge/proxy requests that never reach this application require edge telemetry. No plaintext credentials, cookies, prompt or generated content in the access log. Job inputs are separately owned data requiring a retention policy.

Job terminal update and usage insert are one atomic SQL statement with unique job ID. No charge for polling. Duplicate submission with a matching Idempotency-Key returns the same job; mismatch is rejected. Every current price snapshot is free-v1 and charge_micros=0, USD. Do not retroactively charge. Pixel-steps and elapsed ms are proxy units, not actual GPU utilization. Failed leases/outcomes must be handled explicitly before paid launch.

Admin /admin is server-side role guarded. Includes endpoint metrics and model usage breakdown, and paginated individual request records (filter by time period, endpoint and account; default 30 days). Dashboard shows user's own endpoint totals. Add exports/time-series daily rollups, key-level/account-level drilldowns, provider checkpoint/revision, separate queued/compute/transfer times, token/media-second counters, unit versioning, per-key scopes, retention, audited export and a billing reconciliation job before paid service.

Future payments: introduce immutable price versions and quoted units, reservation/credit limits on admission, actual final settlement idempotently, adjustments as append-only events, invoice reconciliation. No payment provider or charges in this release.
