# ADR 0015 — Observability

Status: Accepted (2026-11-14)

## Decision
- OpenTelemetry API (**@opentelemetry/api 1.10.0**) for instrumentation, a minimal in-process SDK exporting to local rollup tables and ring buffers. OTLP export optional and off by default.
- Logging with `pino` (already a Fastify dependency), central redaction.
- Operational facts of interest (equivocation, integrity failure) are also ledger `evidence.*` events. Metrics and logs are not ledger data.
- Health/readiness/status endpoints report capability labels.

## Alternatives
Prometheus + Grafana (servers, not local-first), vendor APMs (cloud).

## Consequences
Local retention limits. The Command Center implements its own charts from rollups.

## Validation
ST-LOG-1, signal contract tests in `docs/architecture/11-observability-testing.md`.
