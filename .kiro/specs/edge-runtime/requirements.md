# Requirements: Edge Runtime

## Introduction
Local compute: inference supervisor, model registry, capability probing, request scheduling. Architecture: `docs/architecture/09`, ADR 0012.

## Requirements

### R1 Inference port
1. THE system SHALL provide a typed `Inference` implementation over an OpenAI-compatible HTTP API on loopback for chat and embeddings, with timeouts, cancellation and streaming.
2. A non-loopback endpoint SHALL be a T2 configuration change recorded in the ledger (ST-AI-3).

### R2 Supervision
1. THE supervisor SHALL probe health, restart a managed engine with backoff, and transition the node to `Degraded(no-inference)` after repeated failure.
2. THE supervisor SHALL support connecting to an externally managed engine without owning its process.

### R3 Model registry
1. Models SHALL be registered via admin-signed `edge.model.registered` manifests with SHA-256, size, license and minimum profile.
2. THE installer SHALL verify SHA-256 before a model is eligible to load. IF mismatch, THEN THE model SHALL be quarantined and `edge.model.integrity_failed` appended (P-TAMP-6).
3. THE system SHALL NOT redistribute weights in the repository.

### R4 Scheduling
1. Requests SHALL carry priority (`interactive`, `workflow`, `batch`) and deadlines. Expired requests SHALL be cancelled and reported.
2. Concurrency SHALL be bounded by the detected hardware profile.

### R5 Capability probe
1. THE probe SHALL detect CPU, RAM, disk and GPU/VRAM where possible and advertise a hardware profile (E0..E3). Unknown values SHALL be reported as unknown, not guessed.

### R6 Honest metrics
1. Latency and throughput numbers SHALL be reported only from actual measurements recorded with hardware and model digest.
2. IF no engine is installed, THEN THE UI SHALL say so and offer setup instructions.

### R7 Test double
1. THE repository SHALL provide a recorded-response fake inference server for tests, clearly labeled as fake in every report that uses it.
