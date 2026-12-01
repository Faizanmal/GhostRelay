"""Text normalisation, tokenisation and the stemmer shared by retrieval, reranking and embeddings.

The stemmer and tokenizer are specified precisely because the offline TypeScript client
(`packages/knowledge`) re-implements them. Cross-language parity is checked with shared vectors
(`packages/knowledge/fixtures/hashing-vectors.json`).
"""

from __future__ import annotations

import re
import unicodedata

_TOKEN = re.compile(r"[a-z0-9]+(?:[-_.][a-z0-9]+)*")
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]")

STOPWORDS = frozenset(
    [
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "be",
        "been",
        "but",
        "by",
        "can",
        "could",
        "did",
        "do",
        "does",
        "for",
        "from",
        "had",
        "has",
        "have",
        "how",
        "i",
        "if",
        "in",
        "into",
        "is",
        "it",
        "its",
        "may",
        "me",
        "my",
        "no",
        "not",
        "of",
        "on",
        "or",
        "our",
        "should",
        "so",
        "than",
        "that",
        "the",
        "their",
        "then",
        "there",
        "these",
        "they",
        "this",
        "to",
        "up",
        "was",
        "we",
        "were",
        "what",
        "when",
        "where",
        "which",
        "who",
        "whom",
        "why",
        "will",
        "with",
        "would",
        "you",
        "your",
        "shall",
        "must",
        "also",
        "any",
        "each",
        "per",
    ]
)


def normalize_text(text: str) -> str:
    """NFC, LF newlines, no control characters (PostgreSQL text cannot hold NUL)."""
    text = unicodedata.normalize("NFC", text).replace("\r\n", "\n").replace("\r", "\n")
    text = _CONTROL.sub(" ", text)
    return text.replace("\t", " ")


def tokenize(text: str) -> list[str]:
    """Lower-case word tokens. Identifiers such as `p-101` or `iso-9001` stay whole."""
    return _TOKEN.findall(text.lower())


def stem(word: str) -> str:
    """Deliberately small, deterministic suffix stripper (not Porter). Order matters."""
    w = word
    if len(w) > 3 and w.endswith("s") and not w.endswith("ss"):
        w = w[:-1]
    if (len(w) > 6 and w.endswith("ing")) or (len(w) > 6 and w.endswith("ion")):
        w = w[:-3]
    elif len(w) > 4 and w.endswith("ed"):
        w = w[:-2]
    if len(w) > 4 and w.endswith("e"):
        w = w[:-1]
    return w


def content_stems(text: str) -> list[str]:
    """Stemmed non-stopword tokens. Hyphenated identifiers are kept whole and also split."""
    out: list[str] = []
    for tok in tokenize(text):
        if tok in STOPWORDS:
            continue
        parts = re.split(r"[-_.]", tok)
        if len(parts) > 1:
            out.append(tok)
            out.extend(stem(p) for p in parts if p and p not in STOPWORDS)
        else:
            out.append(stem(tok))
    return out


def split_sentences(text: str) -> list[str]:
    parts = re.split(r"(?<=[.!?])\s+(?=[A-Z0-9\"'(\[])|\n+", text)
    return [p.strip() for p in parts if p and p.strip()]


def tsquery_terms(query: str, *, max_terms: int = 24) -> list[str]:
    """Safe `to_tsquery` operands: alphanumerics and inner hyphens only, identifiers quoted."""
    seen: dict[str, None] = {}
    for tok in tokenize(query):
        if tok in STOPWORDS:
            continue
        clean = re.sub(r"[^a-z0-9-]", "", tok.replace("_", "-").replace(".", "-")).strip("-")
        if not clean or clean in STOPWORDS:
            continue
        seen.setdefault(f"'{clean}'" if "-" in clean else clean, None)
        if len(seen) >= max_terms:
            break
    return list(seen)
