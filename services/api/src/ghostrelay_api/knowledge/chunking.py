"""Deterministic, structure-aware chunking (spec KH-01).

Pure function of `(text, options)`. Every chunk is an exact slice `text[start:end]`, so a citation
can always be verified against the stored document text. Properties (tested with Hypothesis):

* coverage: every non-whitespace character of the input lies in at least one chunk
* ordering: chunks are ordered by `start`, non-empty, and `end <= len(text)`
* size: no chunk is longer than `target_chars`
* determinism: same input and options give identical output and identical ids
* stability: ids depend only on (document, version, ordinal, chunker version, chunk text)

Boundaries come from document structure: headings (Markdown `#`, numbered `1.2 Title`, ALL-CAPS
lines), then paragraphs, lines and sentences. Small sections merge with their neighbour, large
ones are packed to the target size with a sentence-aligned overlap inside a section.
"""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass

CHUNKER_VERSION = "kb-chunker/1"
MIN_SECTION_CHARS = 200

_MD_HEADING = re.compile(r"^(#{1,6})\s+(\S.*)$")
_NUM_HEADING = re.compile(r"^(\d{1,2}(?:\.\d{1,2}){0,4})[.)]?\s+([A-Z][^\n]{1,98})$")
_CAPS_HEADING = re.compile(r"^[A-Z][A-Z0-9 &/,'()-]{2,78}$")
_SENTENCE_END = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9\"'(\[])")


class ChunkingError(ValueError):
    """Input exceeds configured limits."""


@dataclass(frozen=True)
class ChunkOptions:
    target_chars: int = 900
    overlap_chars: int = 120
    max_chunks: int = 2_000


@dataclass(frozen=True)
class Chunk:
    ordinal: int
    start: int
    end: int
    text: str
    heading: str


@dataclass(frozen=True)
class _Unit:
    start: int
    end: int
    section_start: bool
    heading: str
    is_heading: bool = False


def chunk_id(document_id: str, version_id: str, ordinal: int, text: str) -> str:
    h = hashlib.sha256(
        f"{CHUNKER_VERSION}|{document_id}|{version_id}|{ordinal}|".encode() + text.encode()
    )
    return h.hexdigest()[:32]


def content_hash(text: str) -> bytes:
    return hashlib.sha256(text.strip().encode()).digest()


def _lines(text: str) -> list[tuple[int, int]]:
    spans: list[tuple[int, int]] = []
    pos = 0
    for line in text.split("\n"):
        spans.append((pos, pos + len(line)))
        pos += len(line) + 1
    return spans


def _heading_of(line: str, prev_blank: bool, next_blank: bool) -> tuple[int, str] | None:
    s = line.strip()
    if not s or len(s) > 100:
        return None
    if m := _MD_HEADING.match(s):
        return len(m.group(1)), m.group(2).strip("# ").strip()
    if prev_blank and (m := _NUM_HEADING.match(s)) and not s.endswith((".", ",", ";")):
        return m.group(1).count(".") + 1, s
    if prev_blank and next_blank and _CAPS_HEADING.match(s) and sum(c.isalpha() for c in s) >= 3:
        return 1, s
    return None


def _split_span(text: str, start: int, end: int, target: int) -> list[tuple[int, int]]:
    """Split [start, end) into pieces of at most `target` chars: lines, sentences, then words."""
    pieces: list[tuple[int, int]] = []
    seg_start = start
    while seg_start < end:
        nl = text.find("\n", seg_start, end)
        seg_end = end if nl == -1 else nl
        pieces.extend(_split_line(text, seg_start, seg_end, target))
        seg_start = seg_end + 1
    return pieces


def _split_line(text: str, start: int, end: int, target: int) -> list[tuple[int, int]]:
    seg = text[start:end]
    if not seg.strip():
        return []
    lead = len(seg) - len(seg.lstrip())
    a, b = start + lead, end - (len(seg) - len(seg.rstrip()))
    if b - a <= target:
        return [(a, b)]
    sentences: list[tuple[int, int]] = []
    last = a
    for m in _SENTENCE_END.finditer(text, a, b):
        sentences.append((last, m.start()))
        last = m.end()
    sentences.append((last, b))
    out: list[tuple[int, int]] = []
    for s0, e in sentences:
        s = s0
        while e - s > target:
            cut = text.rfind(" ", s + target // 2, s + target)
            cut = s + target if cut == -1 else cut
            out.append((s, cut))
            s = cut
            while s < e and text[s] == " ":
                s += 1
        if e > s:
            out.append((s, e))
    return out


def _units(text: str, opts: ChunkOptions) -> list[_Unit]:
    lines = _lines(text)
    stack: list[tuple[int, str]] = []
    units: list[_Unit] = []
    section_pending = True  # the very first unit starts a section
    block_start: int | None = None
    block_end = 0

    def flush(heading: str, *, is_heading: bool = False) -> None:
        nonlocal block_start, section_pending
        if block_start is None:
            return
        for i, (a, b) in enumerate(_split_span(text, block_start, block_end, opts.target_chars)):
            units.append(_Unit(a, b, section_pending and i == 0, heading, is_heading))
            if i == 0:
                section_pending = False
        block_start = None

    def current() -> str:
        return " > ".join(h for _, h in stack)

    for idx, (a, b) in enumerate(lines):
        line = text[a:b]
        prev_blank = idx == 0 or not text[lines[idx - 1][0] : lines[idx - 1][1]].strip()
        next_blank = (
            idx + 1 >= len(lines) or not text[lines[idx + 1][0] : lines[idx + 1][1]].strip()
        )
        head = _heading_of(line, prev_blank, next_blank)
        if head is not None:
            flush(current())
            level, title = head
            while stack and stack[-1][0] >= level:
                stack.pop()
            stack.append((level, title[:120]))
            section_pending = True
            block_start, block_end = a, b
            # The heading line is its own unit so a section boundary is explicit.
            flush(current(), is_heading=True)
            continue
        if not line.strip():
            flush(current())
            continue
        if block_start is None:
            block_start = a
        block_end = b
    flush(current())
    return units


def chunk_text(text: str, options: ChunkOptions | None = None) -> list[Chunk]:
    opts = options or ChunkOptions()
    if opts.overlap_chars >= opts.target_chars:
        msg = "overlap_chars must be smaller than target_chars"
        raise ValueError(msg)
    units = _units(text, opts)
    chunks: list[Chunk] = []
    i = 0
    n = len(units)
    while i < n:
        j = i
        while j + 1 < n:
            nxt = units[j + 1]
            size_after = nxt.end - units[i].start
            if size_after > opts.target_chars:
                break
            # A short section may absorb the next one (tiny headings and preambles), but a chunk that
            # starts mid-section (overlap carry-over) never crosses into the next section.
            fresh = i == 0 or units[i].section_start
            if nxt.section_start and (
                not fresh or units[j].end - units[i].start >= MIN_SECTION_CHARS
            ):
                break
            j += 1
        start, end = units[i].start, units[j].end
        heading = next((u.heading for u in units[i : j + 1] if not u.is_heading), units[i].heading)
        chunks.append(Chunk(len(chunks), start, end, text[start:end], heading))
        if len(chunks) > opts.max_chunks:
            msg = f"document exceeds {opts.max_chunks} chunks"
            raise ChunkingError(msg)
        if j + 1 >= n:
            break
        nxt_i = j + 1
        if units[nxt_i].section_start:
            i = nxt_i
            continue
        k = nxt_i
        for cand in range(i + 1, j + 1):
            if (
                units[j].end - units[cand].start <= opts.overlap_chars
                and units[nxt_i].end - units[cand].start <= opts.target_chars
            ):
                k = cand
                break
        i = max(k, i + 1)
    return chunks
