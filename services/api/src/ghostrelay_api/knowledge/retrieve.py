"""Hybrid retrieval with metadata and permission filtering (spec KH-04, KH-06).

Pipeline: permission + metadata filter (SQL, applied in both legs) -> keyword leg (PostgreSQL
full-text, `ts_rank`) and vector leg (pgvector cosine, HNSW when indexed) -> reciprocal rank fusion
(k = 60) -> optional reranking -> top `limit`. The response reports the mode that actually ran.
Failures of the vector leg (provider down, no embeddings yet, extension error) degrade to keyword
search and say why. Only the current version of an active, readable document is searchable.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from ghostrelay_api.knowledge.embeddings import EmbeddingError, to_pgvector
from ghostrelay_api.knowledge.rerank import Candidate, HeuristicReranker, Reranker
from ghostrelay_api.knowledge.safety import injection_flags
from ghostrelay_api.knowledge.schemas import HitOut, SearchFilters, SearchRequest, SearchResponse
from ghostrelay_api.knowledge.textutil import tsquery_terms
from ghostrelay_api.logs import get_logger

if TYPE_CHECKING:
    from ghostrelay_api.identity.db import Tx
    from ghostrelay_api.knowledge.access import Access
    from ghostrelay_api.knowledge.embeddings import EmbeddingProvider

log = get_logger("ghostrelay_api.knowledge")

RRF_K = 60
MIN_VECTOR_SIMILARITY = 0.12
_MODEL_ID = re.compile(r"^[A-Za-z0-9._:@/-]{1,120}$")

_SELECT = (
    "c.id, c.document_id, c.heading, c.start_char, c.end_char, c.text, d.title, d.doc_type, "
    "d.collection, d.classification, v.version"
)
_FROM = (
    "FROM kb_chunks c JOIN kb_documents d ON d.id = c.document_id "
    "JOIN kb_document_versions v ON v.id = c.version_id AND v.version = d.current_version"
)


@dataclass
class _Cand:
    row: Any
    keyword_rank: int | None = None
    vector_rank: int | None = None
    similarity: float | None = None
    fused: float = 0.0


def filter_sql(f: SearchFilters, params: dict[str, Any]) -> list[str]:
    parts: list[str] = []
    if f.collections:
        parts.append("d.collection = ANY(CAST(:f_col AS text[]))")
        params["f_col"] = list(f.collections)
    if f.doc_types:
        parts.append("d.doc_type = ANY(CAST(:f_dt AS text[]))")
        params["f_dt"] = list(f.doc_types)
    if f.tags:
        parts.append("d.tags && CAST(:f_tags AS text[])")
        params["f_tags"] = list(f.tags)
    if f.resource_ids:
        parts.append("d.resource_id::text = ANY(CAST(:f_res AS text[]))")
        params["f_res"] = [str(r) for r in f.resource_ids]
    if f.document_ids:
        parts.append("d.id::text = ANY(CAST(:f_doc AS text[]))")
        params["f_doc"] = [str(r) for r in f.document_ids]
    if f.source_refs:
        parts.append("d.source_ref = ANY(CAST(:f_src AS text[]))")
        params["f_src"] = list(f.source_refs)
    if f.updated_after is not None:
        parts.append("d.updated_at >= :f_after")
        params["f_after"] = f.updated_after
    return parts


def _keyword(tx: Tx, where: str, params: dict[str, Any], query: str, n: int) -> list[Any]:
    terms = tsquery_terms(query)
    if not terms:
        return []
    return tx.all(
        f"SELECT {_SELECT}, ts_rank(c.tsv, q.q, 1) AS score {_FROM} "
        f"CROSS JOIN (SELECT to_tsquery('english', :tsq) AS q) q WHERE c.tsv @@ q.q AND {where} "
        "ORDER BY score DESC, c.id LIMIT :n",
        {**params, "tsq": " | ".join(terms), "n": n},
    )


def _vector(
    tx: Tx, where: str, params: dict[str, Any], qvec: list[float], model: str, dim: int, n: int
) -> list[Any]:
    if not _MODEL_ID.fullmatch(model) or not 1 <= dim <= 16_000:
        msg = "unsafe embedding model id"
        raise EmbeddingError(msg)
    expr = f"(c.embedding::vector({dim}))"
    qv = f"CAST(:qv AS vector({dim}))"
    try:
        with tx.conn.begin_nested():
            tx.run("SET LOCAL hnsw.iterative_scan = relaxed_order")
    except Exception:  # older pgvector without iterative scans
        log.debug("hnsw_iterative_scan_unavailable")
    return tx.all(
        f"SELECT {_SELECT}, 1 - ({expr} <=> {qv}) AS sim {_FROM} "
        f"WHERE c.embed_model = '{model}' AND c.embedding IS NOT NULL AND {where} "
        f"ORDER BY {expr} <=> {qv} LIMIT :n",
        {**params, "qv": to_pgvector(qvec), "n": n},
    )


def embedded_chunk_count(tx: Tx, model: str) -> int:
    return int(
        tx.scalar(
            "SELECT count(*) FROM kb_chunks WHERE embed_model = :m AND embedding IS NOT NULL",
            {"m": model},
        )
        or 0
    )


def search(  # noqa: PLR0912, PLR0915 - one linear pipeline; splitting would hide the leg order
    tx: Tx,
    access: Access,
    embedder: EmbeddingProvider | None,
    req: SearchRequest,
    *,
    reranker: Reranker | None = None,
) -> SearchResponse:
    cond, params = access.sql("d")
    where_parts = [cond, *filter_sql(req.filters, params)]
    where = " AND ".join(where_parts)
    pool = max(50, req.limit * 6)
    cands: dict[str, _Cand] = {}
    degraded: str | None = None
    ran_vector = False
    ran_keyword = False

    if req.mode in ("hybrid", "keyword"):
        rows = _keyword(tx, where, params, req.query, pool)
        ran_keyword = True
        for rank, row in enumerate(rows, 1):
            c = cands.setdefault(row.id, _Cand(row))
            c.keyword_rank = rank
            c.fused += 1 / (RRF_K + rank)

    if req.mode in ("hybrid", "vector"):
        if embedder is None:
            degraded = "no embedding provider configured"
        else:
            try:
                if embedded_chunk_count(tx, embedder.info.model_id) == 0:
                    degraded = "no chunks are embedded for the current model yet"
                else:
                    qvec = embedder.embed([req.query])[0]
                    with tx.conn.begin_nested():
                        rows = _vector(
                            tx, where, params, qvec, embedder.info.model_id, embedder.info.dim, pool
                        )
                    ran_vector = True
                    rank = 0
                    for row in rows:
                        if row.sim < MIN_VECTOR_SIMILARITY:
                            continue
                        rank += 1
                        c = cands.setdefault(row.id, _Cand(row))
                        c.vector_rank = rank
                        c.similarity = float(row.sim)
                        c.fused += 1 / (RRF_K + rank)
            except EmbeddingError as exc:
                degraded = f"vector search unavailable: {str(exc)[:120]}"
            except Exception as exc:
                log.warning("kb_vector_leg_failed", error=type(exc).__name__)
                degraded = f"vector search failed: {type(exc).__name__}"

    mode: str = "hybrid" if ran_vector and ran_keyword else "vector" if ran_vector else "keyword"
    ordered = sorted(cands.values(), key=lambda c: (-c.fused, c.row.id))[: max(req.limit * 3, 20)]
    reranked = False
    scores: dict[str, tuple[float, float]] = {}
    if req.rerank and ordered:
        rr = reranker or HeuristicReranker()
        scored = rr.rerank(
            req.query,
            [Candidate(c.row.id, c.row.title, c.row.heading, c.row.text, c.fused) for c in ordered],
        )
        scores = {s.candidate.chunk_id: (s.score, s.coverage) for s in scored}
        by_id = {c.row.id: c for c in ordered}
        ordered = [by_id[s.candidate.chunk_id] for s in scored]
        reranked = True
    hits = [
        HitOut(
            chunk_id=c.row.id,
            document_id=c.row.document_id,
            document_title=c.row.title,
            doc_type=c.row.doc_type,
            collection=c.row.collection,
            classification=c.row.classification,
            version=c.row.version,
            heading=c.row.heading,
            start_char=c.row.start_char,
            end_char=c.row.end_char,
            text=c.row.text,
            keyword_rank=c.keyword_rank,
            vector_rank=c.vector_rank,
            vector_similarity=c.similarity,
            fused_score=round(c.fused, 6),
            rerank_score=None if c.row.id not in scores else round(scores[c.row.id][0], 6),
            coverage=None if c.row.id not in scores else round(scores[c.row.id][1], 6),
            flags=injection_flags(c.row.text),
        )
        for c in ordered[: req.limit]
    ]
    if req.mode == "hybrid" and not ran_vector and degraded is None:
        degraded = "vector leg did not run"
    return SearchResponse(
        mode=mode,
        requested_mode=req.mode,
        reranked=reranked,
        reranker=(reranker.reranker_id if reranker else HeuristicReranker.reranker_id)
        if reranked
        else None,
        embedding_model=None if embedder is None else embedder.info.model_id,
        degraded_reason=degraded if req.mode != "keyword" else None,
        hits=hits,
    )
