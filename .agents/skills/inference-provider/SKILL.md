---
name: inference-provider
description: Add, modify, evaluate or integrate a model or inference provider.
---
1. Record model ID, pinned checkpoint/license, runtime, hardware, accepted parameters, limits, capability and metering units.
2. Add modality-specific DTOs and explicit registry entries; validate again at the private worker boundary. A provider is an engine, not an account/queue/billing system.
3. Use allowlisted parameters only. Never run arbitrary browser-supplied flags, shell commands, paths or Hugging Face tokens. Bind private, authenticate and bound concurrency/time/body/output.
4. Return structured outcomes; preserve job identity/failure. Meter completion atomically and avoid duplicate jobs on retry; no fabricated output or benchmarks.
5. Test with fixtures in CI and run an approved real-model acceptance on designated hardware before catalog activation. Record measured resource/timing results and known limitations.
