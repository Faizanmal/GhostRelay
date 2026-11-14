# Design: Edge Runtime

## Package
`packages/edge`: `client/` (HTTP client, streaming parser, retries), `supervisor/`, `registry/`, `probe/`, `scheduler/`, `fake-server/` (test only).

## Engines
Primary targets: llama.cpp `llama-server` and Ollama (both expose OpenAI-compatible endpoints, to be confirmed in spike S-09 on the dev machine against their current docs). No engine is bundled.

## Components and flows
See `docs/architecture/09` §2. The `Inference` port is consumed by GhostMind and Knowledge Hub.

## Model supply chain
Manifest event → blob fetch by hash (LAN peers via RelayNet blob sync, or manual import) → verify → mark eligible → engine loads from verified path. Engine is told only about verified paths.

## Scheduler
Priority queue with per-class concurrency, deadlines using monotonic clock, cancellation via `AbortController`.

## Probe
Node `os` module for CPU/RAM. GPU detection via vendor tools only if present (e.g. queries to `nvidia-smi` output parsing, guarded and optional). Failure returns `unknown`.

## Failure modes
See `docs/architecture/09` §7.

## Testing
Fake server for protocol tests (labeled). Supervisor restart tests with a fake process. Integrity tests with corrupted blobs. Real-engine smoke test only when available, with report including hardware and model digest.

## Dependencies
needs F-05, K-09. Blocks GM-07, KH-05. Spike S-09 first.
