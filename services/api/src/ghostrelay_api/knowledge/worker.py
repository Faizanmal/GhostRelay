"""Ingestion worker loop (`ghostrelay-api kb-worker`).

Polls the job table. Safe to run several instances: jobs are claimed with a lease and
`FOR UPDATE SKIP LOCKED`. A crashed worker's job is reclaimed once its lease expires.
"""

from __future__ import annotations

import signal
import time
from typing import TYPE_CHECKING

from ghostrelay_api.knowledge import ingest
from ghostrelay_api.knowledge.embeddings import make_embedder
from ghostrelay_api.logs import get_logger

if TYPE_CHECKING:
    from types import FrameType

    from sqlalchemy import Engine

    from ghostrelay_api.config import Settings

log = get_logger("ghostrelay_api.knowledge.worker")


def run_worker(settings: Settings, engine: Engine, *, once: bool, interval: float) -> int:
    from ghostrelay_api.identity.context import system_clock

    embedder = make_embedder(settings)
    stop = False

    def _stop(_signum: int, _frame: FrameType | None) -> None:
        nonlocal stop
        stop = True

    signal.signal(signal.SIGINT, _stop)
    signal.signal(signal.SIGTERM, _stop)
    log.info("kb_worker_started", embedding_model=embedder.info.model_id, once=once)
    while not stop:
        report = ingest.run_pending(engine, settings, embedder, system_clock())
        busy = report.processed or report.embedded_versions
        if busy:
            log.info("kb_worker_pass", **report.__dict__)
        if once:
            break
        if not busy:
            time.sleep(interval)
    return 0
