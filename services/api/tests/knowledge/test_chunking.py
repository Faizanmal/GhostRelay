"""Deterministic chunker: properties (spec KH-01) and examples."""

from __future__ import annotations

import pytest
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

from ghostrelay_api.knowledge.chunking import (
    CHUNKER_VERSION,
    ChunkingError,
    ChunkOptions,
    chunk_id,
    chunk_text,
)

OPTS = ChunkOptions(target_chars=300, overlap_chars=60, max_chunks=5_000)

words = st.text(
    alphabet=st.characters(categories=("L", "N"), max_codepoint=0x24F), min_size=1, max_size=12
)
sentence = st.lists(words, min_size=1, max_size=18).map(lambda w: " ".join(w) + ".")
paragraph = st.lists(sentence, min_size=1, max_size=8).map(" ".join)
heading = st.sampled_from(["# Overview", "## 1.2 Seals", "SAFETY NOTES", "3. Limits", "### Steps"])
block = st.one_of(paragraph, heading)
documents = st.lists(block, min_size=1, max_size=25).map("\n\n".join)

CFG = settings(max_examples=150, deadline=None, suppress_health_check=[HealthCheck.too_slow])


@given(documents)
@CFG
def test_chunks_are_exact_slices_in_order(text: str) -> None:
    chunks = chunk_text(text, OPTS)
    last_start = -1
    for i, c in enumerate(chunks):
        assert c.ordinal == i
        assert text[c.start : c.end] == c.text
        assert c.text.strip()
        assert c.start > last_start
        last_start = c.start


@given(documents)
@CFG
def test_every_non_space_character_is_covered(text: str) -> None:
    covered = [False] * len(text)
    for c in chunk_text(text, OPTS):
        for i in range(c.start, c.end):
            covered[i] = True
    missed = [i for i, ch in enumerate(text) if not ch.isspace() and not covered[i]]
    assert not missed, f"uncovered characters at {missed[:5]}"


@given(documents)
@CFG
def test_chunk_size_is_bounded(text: str) -> None:
    for c in chunk_text(text, OPTS):
        assert len(c.text) <= OPTS.target_chars


@given(documents)
@CFG
def test_deterministic_and_stable_ids(text: str) -> None:
    a = chunk_text(text, OPTS)
    b = chunk_text(text, OPTS)
    assert a == b
    ids = [chunk_id("doc", "ver", c.ordinal, c.text) for c in a]
    assert ids == [chunk_id("doc", "ver", c.ordinal, c.text) for c in b]
    assert len(set(ids)) == len(ids)


def test_chunk_id_depends_on_inputs() -> None:
    base = chunk_id("d", "v", 0, "text")
    assert len(base) == 32
    assert base != chunk_id("d2", "v", 0, "text")
    assert base != chunk_id("d", "v2", 0, "text")
    assert base != chunk_id("d", "v", 1, "text")
    assert base != chunk_id("d", "v", 0, "other")
    assert CHUNKER_VERSION.startswith("kb-chunker/")


def test_headings_start_new_chunks_and_are_recorded() -> None:
    text = (
        "# Manual\n\n## 1. Seals\n\n"
        + "Seal text sentence. " * 20
        + "\n\n## 2. Bearings\n\n"
        + "Bearing text sentence. " * 20
    )
    chunks = chunk_text(text, ChunkOptions(300, 40))
    seals = [c for c in chunks if "Seal text" in c.text]
    bearings = [c for c in chunks if "Bearing text" in c.text]
    assert seals
    assert bearings
    assert all("Seals" in c.heading for c in seals)
    assert all("Bearings" in c.heading for c in bearings)
    assert not any("Seal text" in c.text and "Bearing text" in c.text for c in chunks)


def test_empty_and_whitespace_input() -> None:
    assert chunk_text("") == []
    assert chunk_text("  \n\n  ") == []


def test_very_long_unbroken_token_is_split() -> None:
    chunks = chunk_text("x" * 1000, ChunkOptions(300, 40))
    assert all(len(c.text) <= 300 for c in chunks)
    assert "".join(c.text for c in chunks).count("x") >= 1000


def test_limit_is_enforced() -> None:
    text = "\n\n".join(f"Paragraph number {i} has some words in it." for i in range(200))
    with pytest.raises(ChunkingError):
        chunk_text(text, ChunkOptions(80, 10, max_chunks=5))


def test_invalid_options() -> None:
    with pytest.raises(ValueError, match="overlap"):
        chunk_text("abc", ChunkOptions(100, 100))


def test_single_edit_changes_only_nearby_chunks() -> None:
    """Incremental indexing relies on unaffected passages keeping identical text."""
    sections = [
        f"## {i}. Section {i}\n\n" + f"Statement {i} about equipment. " * 12 for i in range(8)
    ]
    before = chunk_text("\n\n".join(sections), ChunkOptions(300, 40))
    sections[5] = sections[5].replace("Statement 5", "Revised 5")
    after = chunk_text("\n\n".join(sections), ChunkOptions(300, 40))
    unchanged = {c.text for c in before} & {c.text for c in after}
    assert len(unchanged) >= len(before) - 3
