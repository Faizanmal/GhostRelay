"""Configurable embedding providers (spec KH-05).

* `HashingEmbedder` (default): deterministic feature hashing over stemmed words, word bigrams and
  character trigrams. Offline, no model download, identical output in TypeScript (offline client).
  It captures lexical and sub-word similarity, NOT synonymy. Reported as `semantic: false`.
* `OpenAICompatibleEmbedder`: any `/embeddings` endpoint (Ollama, vLLM, llama.cpp server, OpenAI).
  Locality is declared by the operator. Cloud endpoints receive document text, so they need
  `GR_KB_ALLOW_OFF_NODE=true`, enforced in `Settings`.

Vectors are L2-normalised so cosine distance (`<=>`) equals dot-product ranking.
"""

from __future__ import annotations

import itertools
import math
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Protocol

import httpx

from ghostrelay_api.config import Settings
from ghostrelay_api.knowledge.textutil import content_stems

HASHING_MODEL = "hashing-v1"
HASHING_DEFAULT_DIM = 256
BATCH_SIZE = 32
MAX_RESPONSE_BYTES = 8_000_000


class EmbeddingError(Exception):
    """Embedding failed. Ingestion keeps the keyword index and retries embeddings later."""


@dataclass(frozen=True)
class EmbeddingInfo:
    provider: str
    model_id: str
    dim: int
    locality: str
    semantic: bool


class EmbeddingProvider(Protocol):
    info: EmbeddingInfo

    def embed(self, texts: Sequence[str]) -> list[list[float]]: ...


def fnv1a32(data: bytes) -> int:
    h = 0x811C9DC5
    for b in data:
        h ^= b
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def hashing_features(text: str) -> dict[str, float]:
    stems = content_stems(text)
    feats: dict[str, float] = {}
    for s in stems:
        feats["u:" + s] = feats.get("u:" + s, 0.0) + 1.0
    for a, b in itertools.pairwise(stems):
        key = f"b:{a} {b}"
        feats[key] = feats.get(key, 0.0) + 0.5
    for s in stems:
        if len(s) >= 5:
            padded = f"^{s}$"
            for i in range(len(padded) - 2):
                key = "c:" + padded[i : i + 3]
                feats[key] = feats.get(key, 0.0) + 0.15
    return feats


def hashing_vector(text: str, dim: int) -> list[float]:
    vec = [0.0] * dim
    for feat, weight in hashing_features(text).items():
        h = fnv1a32(feat.encode("utf-8"))
        vec[h % dim] += weight if (h >> 31) == 0 else -weight
    return normalize(vec)


def normalize(vec: list[float]) -> list[float]:
    norm = math.sqrt(sum(x * x for x in vec))
    return vec if norm == 0 else [x / norm for x in vec]


class HashingEmbedder:
    def __init__(self, dim: int = HASHING_DEFAULT_DIM) -> None:
        model_id = HASHING_MODEL if dim == HASHING_DEFAULT_DIM else f"{HASHING_MODEL}-d{dim}"
        self.info = EmbeddingInfo("hashing", model_id, dim, "local", semantic=False)

    def embed(self, texts: Sequence[str]) -> list[list[float]]:
        return [hashing_vector(t, self.info.dim) for t in texts]


class OpenAICompatibleEmbedder:
    def __init__(
        self,
        *,
        base_url: str,
        model: str,
        dim: int,
        api_key: str | None,
        locality: str,
        client: httpx.Client | None = None,
        timeout: float = 30.0,
    ) -> None:
        self._url = base_url.rstrip("/") + "/embeddings"
        self._model = model
        self._key = api_key
        self._client = client or httpx.Client(timeout=timeout, follow_redirects=False)
        self.info = EmbeddingInfo("openai_compatible", f"oa:{model}:{dim}", dim, locality, True)

    def embed(self, texts: Sequence[str]) -> list[list[float]]:
        out: list[list[float]] = []
        for i in range(0, len(texts), BATCH_SIZE):
            out.extend(self._batch([t[:8000] for t in texts[i : i + BATCH_SIZE]]))
        return out

    def _batch(self, texts: list[str]) -> list[list[float]]:
        headers = {"content-type": "application/json"}
        if self._key:
            headers["authorization"] = f"Bearer {self._key}"
        try:
            response = self._client.post(
                self._url, json={"model": self._model, "input": texts}, headers=headers
            )
        except httpx.HTTPError as exc:
            msg = f"embedding endpoint unreachable ({type(exc).__name__})"
            raise EmbeddingError(msg) from None
        if response.status_code != 200:
            msg = f"embedding endpoint returned HTTP {response.status_code}"
            raise EmbeddingError(msg)
        if len(response.content) > MAX_RESPONSE_BYTES:
            msg = "embedding response too large"
            raise EmbeddingError(msg)
        try:
            data = sorted(response.json()["data"], key=lambda d: d["index"])
            vectors = [[float(x) for x in d["embedding"]] for d in data]
        except ValueError, KeyError, TypeError:
            msg = "embedding response is malformed"
            raise EmbeddingError(msg) from None
        if len(vectors) != len(texts) or any(len(v) != self.info.dim for v in vectors):
            msg = f"embedding count or dimension mismatch (expected dim {self.info.dim})"
            raise EmbeddingError(msg)
        return [normalize(v) for v in vectors]


def make_embedder(settings: Settings) -> EmbeddingProvider:
    if settings.kb_embedding_provider == "openai_compatible":
        if not (
            settings.kb_embedding_base_url and settings.kb_embedding_model
        ):  # validated in Settings
            return HashingEmbedder(settings.kb_embedding_dim)
        key = settings.kb_embedding_api_key
        return OpenAICompatibleEmbedder(
            base_url=settings.kb_embedding_base_url,
            model=settings.kb_embedding_model,
            dim=settings.kb_embedding_dim,
            api_key=None if key is None else key.get_secret_value(),
            locality=settings.kb_embedding_locality,
        )
    return HashingEmbedder(settings.kb_embedding_dim)


def to_pgvector(vec: Sequence[float]) -> str:
    return "[" + ",".join(f"{x:.7g}" for x in vec) + "]"
