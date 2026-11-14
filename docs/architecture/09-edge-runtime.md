# 09 — Edge Computing Architecture

## 1. Scope

Edge Runtime provides local compute and inference on each capable node: an inference supervisor (talks to a separate local inference server), a model registry, embedding generation for Knowledge Hub, and compute-capability advertisement for scheduling.

Inference engines are separate processes (llama.cpp `llama-server` or Ollama), reached over an OpenAI-compatible HTTP API on loopback. GhostRelay does not embed model weights or native inference in the Node process. Rationale: crash isolation, GPU driver independence, upgradability (ADR 0012).

## 2. Components

```mermaid
flowchart TB
  subgraph Node["Full node"]
    SUP["Inference supervisor<br/>(health, restart, backoff, queue)"]
    REG["Model registry<br/>(manifests, digests, install state)"]
    SCHED["Request scheduler<br/>(priority, concurrency, deadlines)"]
    CAP["Capability probe<br/>(CPU, RAM, GPU/VRAM, disk)"]
    PORT["Inference port (typed client)"]
  end
  SRV["Inference server process<br/>(llama.cpp / Ollama)"]
  BL["Blob store"]
  MODS["GhostMind / Knowledge Hub"]
  MODS --> PORT --> SCHED --> SUP --> SRV
  REG --> BL
  CAP --> REG
  SRV -. "loads GGUF from disk" .-> BL
```

## 3. Model registry and supply chain

- **Manifest** (`edge.model.registered` ledger event, admin-signed): name, family, parameter count, quantization, file sha256, size, license, intended use (`chat` | `embed`), minimum hardware profile.
- Weights are blobs fetched by hash (LAN peers first, original source only when online and approved). The installer verifies SHA-256 **before** the model is eligible to load.
- Only manifests signed by an admin principal are loadable (prevents model substitution). Third-party model downloads are T2 (egress + disk).
- Model license metadata is displayed and stored. GhostRelay does not redistribute model weights in the repository.

## 4. Hardware profiles and recommendations

Not measured yet. Targets will be replaced with measured results in `docs/test-reports/` (Phase 4).

| Profile | Typical hardware | Intended workloads |
| --- | --- | --- |
| E0 (no inference) | Any node, Raspberry Pi class | Rule-based Sentinel, FTS search, no LLM |
| E1 (CPU / small) | 8+ GB RAM laptop, no GPU | Small quantized models for summarization and embeddings. Latency not guaranteed |
| E2 (GPU workstation) | 16-24 GB VRAM | Mid-size models for Investigator/Planner and local embeddings at interactive latency |
| E3 (edge server) | 48+ GB VRAM or multi-GPU | Larger models, concurrent agent runs |

Compute recommendation (see `docs/blockers.md`): develop and validate Edge/GhostMind on an E2 machine and run the multi-node partition rig (5+ nodes) on Linux hosts or CI runners. This does **not** reduce scope. Where hardware is unavailable, Edge tests run against a recorded-response fake server and are labeled as such.

## 5. Scheduling and fairness

- Priority classes: `interactive` (human waiting), `workflow` (automation), `batch` (embedding, indexing). Preemption between batches only.
- Concurrency limited by profile (`maxParallel`). Requests carry deadlines, and expired requests are cancelled and reported.
- KV/cache reuse is left to the engine.

## 6. Local-first data flow guarantees

- Prompts, retrieved context and outputs never leave the node unless an approved egress effect sends them. The Inference port has no outbound URL configuration other than loopback by default. A non-loopback inference endpoint is a T2 config change recorded in the ledger.
- Embeddings are generated locally per node and per model digest and stored in the derived `kb_vec` table (not synced).

## 7. Failure behavior

| Failure | Behavior |
| --- | --- |
| Inference server crash | Supervisor restarts with backoff (max N). Queue holds `interactive` requests until deadline. Node enters `Degraded(no-inference)` after N failures |
| OOM / GPU error | Request fails with `DependencyUnavailable`. Supervisor can drop to a smaller registered model if policy allows |
| Model digest mismatch on load | Model marked `quarantined`. Event `edge.model.integrity_failed` appended |
| Disk full | Model installs refused. Node reports `Degraded(storage)` |
