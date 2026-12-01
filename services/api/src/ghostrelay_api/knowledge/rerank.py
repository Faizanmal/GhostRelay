"""Reranking (spec KH-04).

`HeuristicReranker` (`heuristic-v1`) is a deterministic, local re-scorer over the fused candidate
list. It is not a learned cross-encoder. It adds signals that reciprocal-rank fusion cannot see:
IDF-weighted query-term coverage, adjacent query-term pairs, exact identifier matches (asset tags,
part numbers) and heading matches. The evaluation harness reports retrieval quality with and
without it, so its value is measured, not assumed.
"""

from __future__ import annotations

import itertools
import math
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Protocol

from ghostrelay_api.knowledge.textutil import content_stems, tokenize

RERANKER_ID = "heuristic-v1"


@dataclass(frozen=True)
class Candidate:
    chunk_id: str
    title: str
    heading: str
    text: str
    fused: float  # reciprocal-rank-fusion score of the candidate


@dataclass(frozen=True)
class Scored:
    candidate: Candidate
    score: float
    coverage: float


class Reranker(Protocol):
    reranker_id: str

    def rerank(self, query: str, candidates: Sequence[Candidate]) -> list[Scored]: ...


def _identifiers(query: str) -> list[str]:
    return [t for t in tokenize(query) if any(c.isdigit() for c in t) and len(t) >= 3]


class HeuristicReranker:
    reranker_id = RERANKER_ID

    def rerank(self, query: str, candidates: Sequence[Candidate]) -> list[Scored]:
        q = list(dict.fromkeys(content_stems(query)))
        if not candidates:
            return []
        docs = [set(content_stems(f"{c.title} {c.heading} {c.text}")) for c in candidates]
        n = len(candidates)
        idf = {t: math.log(1 + (n + 1) / (1 + sum(t in d for d in docs))) for t in q}
        total_idf = sum(idf.values()) or 1.0
        ids = _identifiers(query)
        max_fused = max(c.fused for c in candidates) or 1.0
        out: list[Scored] = []
        for c, d in zip(candidates, docs, strict=True):
            coverage = sum(idf[t] for t in q if t in d) / total_idf
            stems_seq = content_stems(c.text)
            pairs = list(itertools.pairwise(q))
            adj = {(a, b) for a, b in itertools.pairwise(stems_seq)}
            bigram = sum(p in adj for p in pairs) / len(pairs) if pairs else 0.0
            low = f"{c.title} {c.heading} {c.text}".lower()
            ident = sum(i in low for i in ids) / len(ids) if ids else 0.0
            head_stems = set(content_stems(f"{c.title} {c.heading}"))
            head = sum(idf[t] for t in q if t in head_stems) / total_idf
            score = (
                0.50 * coverage
                + 0.15 * bigram
                + 0.12 * ident
                + 0.10 * head
                + 0.13 * (c.fused / max_fused)
            )
            out.append(Scored(c, score, coverage))
        out.sort(key=lambda s: (-s.score, s.candidate.chunk_id))
        return out
