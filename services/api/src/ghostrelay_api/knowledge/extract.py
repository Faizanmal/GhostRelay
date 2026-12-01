"""Text extraction and metadata processing (spec KH-02, KH-07).

Supported: plain text, Markdown (with simple front matter), HTML, CSV, JSON, PDF (pypdf), DOCX
(zip + defusedxml). Anything else is rejected with a permanent `ExtractionError`. Extraction never
executes content: HTML scripts and styles are dropped, XML is parsed with defusedxml, ZIP members
are size-limited, PDFs are text-only.
"""

from __future__ import annotations

import csv
import io
import json
import re
import zipfile
from dataclasses import dataclass, field
from html.parser import HTMLParser
from pathlib import PurePosixPath
from typing import Any, ClassVar

from ghostrelay_api.knowledge.textutil import normalize_text

MAX_TEXT_CHARS = 2_000_000
MAX_DOCX_XML_BYTES = 20_000_000
MAX_PDF_PAGES = 1_000
MAX_CSV_ROWS = 20_000

TEXT_EXTENSIONS = {".txt", ".text", ".log", ".rst"}
MARKDOWN_EXTENSIONS = {".md", ".markdown"}


class ExtractionError(Exception):
    """Permanent failure: retrying the same bytes cannot succeed."""

    def __init__(self, code: str, detail: str) -> None:
        super().__init__(detail)
        self.code = code
        self.detail = detail


@dataclass
class Extracted:
    text: str
    extractor: str
    title: str | None = None
    metadata: dict[str, Any] = field(default_factory=dict)


def sniff(filename: str, media_type: str, raw: bytes) -> str:
    """Return the extractor kind. Content signatures win over the claimed type."""
    ext = PurePosixPath(filename.lower()).suffix
    if raw.startswith(b"%PDF-"):
        return "pdf"
    if raw.startswith(b"PK\x03\x04"):
        if ext == ".docx" or "wordprocessingml" in media_type:
            return "docx"
        raise ExtractionError("unsupported_type", "ZIP archives are not supported")
    if ext == ".pdf" or media_type == "application/pdf":
        raise ExtractionError("corrupt", "file is not a valid PDF")
    if ext == ".docx":
        raise ExtractionError("corrupt", "file is not a valid DOCX")
    if ext in {".html", ".htm"} or media_type == "text/html":
        return "html"
    if ext == ".csv" or media_type == "text/csv":
        return "csv"
    if ext == ".json" or media_type == "application/json":
        return "json"
    if ext in MARKDOWN_EXTENSIONS or media_type == "text/markdown":
        return "markdown"
    if ext in TEXT_EXTENSIONS or media_type.startswith("text/"):
        return "text"
    raise ExtractionError("unsupported_type", f"unsupported file type: {ext or media_type}")


def decode_bytes(raw: bytes) -> str:
    if raw.startswith(b"\xef\xbb\xbf"):
        return raw[3:].decode("utf-8", errors="replace")
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        return raw.decode("utf-16", errors="replace")
    if b"\x00" in raw[:2048]:
        raise ExtractionError("binary", "file looks binary")
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("cp1252", errors="replace")


_FRONT = re.compile(r"\A---\n(.*?)\n---\n", re.DOTALL)


def parse_front_matter(text: str) -> tuple[dict[str, Any], str]:
    """Minimal `key: value` front matter (no YAML parser: untrusted input)."""
    m = _FRONT.match(text)
    if not m:
        return {}, text
    meta: dict[str, Any] = {}
    for line in m.group(1).split("\n")[:40]:
        if ":" not in line:
            continue
        key, value = line.split(":", 1)
        key = key.strip().lower()
        value = value.strip().strip("\"'")
        if not re.fullmatch(r"[a-z][a-z0-9_]{0,29}", key):
            continue
        if key == "tags":
            meta[key] = [t.strip() for t in value.strip("[]").split(",") if t.strip()][:20]
        else:
            meta[key] = value[:300]
    return meta, text[m.end() :]


class _HtmlText(HTMLParser):
    BLOCK: ClassVar[set[str]] = {
        "p",
        "div",
        "br",
        "li",
        "tr",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "section",
        "table",
    }

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.skip = 0
        self.title: str | None = None
        self._in_title = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in {"script", "style", "noscript", "template"}:
            self.skip += 1
        elif tag == "title":
            self._in_title = True
        elif tag in {"h1", "h2", "h3", "h4", "h5", "h6"}:
            self.parts.append("\n\n" + "#" * int(tag[1]) + " ")
        elif tag in self.BLOCK:
            self.parts.append("\n")
        elif tag in {"td", "th"}:
            self.parts.append(" | ")

    def handle_endtag(self, tag: str) -> None:
        if tag in {"script", "style", "noscript", "template"}:
            self.skip = max(0, self.skip - 1)
        elif tag == "title":
            self._in_title = False
        elif tag in self.BLOCK or tag in {"h1", "h2", "h3", "h4", "h5", "h6"}:
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        if self._in_title and self.title is None:
            self.title = data.strip()[:300] or None
        if not self.skip and not self._in_title:
            self.parts.append(data)


def _extract_html(raw: bytes) -> Extracted:
    parser = _HtmlText()
    parser.feed(decode_bytes(raw))
    text = re.sub(r"[ \t]+", " ", "".join(parser.parts))
    text = re.sub(r"\n[ \t]+", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    return Extracted(text, "html", parser.title)


def _extract_csv(raw: bytes) -> Extracted:
    reader = csv.reader(io.StringIO(decode_bytes(raw)))
    try:
        header = next(reader)
    except StopIteration:
        return Extracted("", "csv")
    lines: list[str] = []
    for i, row in enumerate(reader):
        if i >= MAX_CSV_ROWS:
            raise ExtractionError("too_large", f"CSV has more than {MAX_CSV_ROWS} rows")
        pairs = [
            f"{h.strip()}: {v.strip()}" for h, v in zip(header, row, strict=False) if v.strip()
        ]
        if pairs:
            lines.append(f"Row {i + 1}. {'; '.join(pairs)}.")
    return Extracted(
        "\n".join(lines), "csv", metadata={"columns": [h.strip() for h in header][:50]}
    )


def _flatten(value: object, path: str, out: list[str], depth: int = 0) -> None:
    if len(out) > 50_000 or depth > 8:
        return
    if isinstance(value, dict):
        for k, v in value.items():
            _flatten(v, f"{path}.{k}" if path else str(k), out, depth + 1)
    elif isinstance(value, list):
        for i, v in enumerate(value[:1000]):
            _flatten(v, f"{path}[{i}]", out, depth + 1)
    elif value is not None:
        out.append(f"{path}: {value}")


def _extract_json(raw: bytes) -> Extracted:
    try:
        data = json.loads(decode_bytes(raw))
    except json.JSONDecodeError as exc:
        raise ExtractionError("corrupt", "invalid JSON") from exc
    lines: list[str] = []
    _flatten(data, "", lines)
    return Extracted("\n".join(lines), "json")


def _extract_pdf(raw: bytes) -> Extracted:
    from pypdf import PdfReader
    from pypdf.errors import PyPdfError

    try:
        reader = PdfReader(io.BytesIO(raw))
        if reader.is_encrypted:
            raise ExtractionError("encrypted", "encrypted PDFs are not supported")
        if len(reader.pages) > MAX_PDF_PAGES:
            raise ExtractionError("too_large", f"PDF has more than {MAX_PDF_PAGES} pages")
        pages = [(page.extract_text() or "").strip() for page in reader.pages]
        info = reader.metadata
    except ExtractionError:
        raise
    except (PyPdfError, ValueError, KeyError, OSError, RecursionError) as exc:
        raise ExtractionError("corrupt", "could not read PDF") from exc
    text = "\n\n".join(p for p in pages if p)
    if not text.strip():
        raise ExtractionError("no_text", "PDF contains no extractable text (scanned image?)")
    title = (str(info.title).strip()[:300] or None) if info and info.title else None
    return Extracted(text, "pdf", title, {"pages": len(pages)})


def _extract_docx(raw: bytes) -> Extracted:
    from defusedxml import ElementTree
    from defusedxml.common import DefusedXmlException

    ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            info = {i.filename: i for i in z.infolist()}
            doc = info.get("word/document.xml")
            if doc is None:
                raise ExtractionError("corrupt", "DOCX has no word/document.xml")
            if doc.file_size > MAX_DOCX_XML_BYTES:
                raise ExtractionError("too_large", "DOCX body is too large")
            root = ElementTree.fromstring(z.read(doc))
            title = None
            core = info.get("docProps/core.xml")
            if core is not None and core.file_size < 1_000_000:
                for el in ElementTree.fromstring(z.read(core)).iter():
                    if el.tag.endswith("}title") and el.text:
                        title = el.text.strip()[:300] or None
    except ExtractionError:
        raise
    except (
        zipfile.BadZipFile,
        DefusedXmlException,
        ElementTree.ParseError,
        KeyError,
        OSError,
    ) as exc:
        raise ExtractionError("corrupt", "could not read DOCX") from exc
    paras: list[str] = []
    for p in root.iter(f"{ns}p"):
        style = p.find(f"{ns}pPr/{ns}pStyle")
        level = 0
        if style is not None:
            val = style.get(f"{ns}val", "")
            m = re.fullmatch(r"Heading([1-6])", val)
            level = int(m.group(1)) if m else 0
        txt = "".join(
            ("\t" if t.tag == f"{ns}tab" else t.text or "")
            for t in p.iter()
            if t.tag in {f"{ns}t", f"{ns}tab"}
        ).strip()
        if txt:
            paras.append(("#" * level + " " if level else "") + txt)
    return Extracted("\n\n".join(paras), "docx", title)


def extract(filename: str, media_type: str, raw: bytes) -> Extracted:
    kind = sniff(filename, media_type, raw)
    if kind == "pdf":
        result = _extract_pdf(raw)
    elif kind == "docx":
        result = _extract_docx(raw)
    elif kind == "html":
        result = _extract_html(raw)
    elif kind == "csv":
        result = _extract_csv(raw)
    elif kind == "json":
        result = _extract_json(raw)
    else:
        text = decode_bytes(raw)
        meta, body = parse_front_matter(normalize_text(text)) if kind == "markdown" else ({}, text)
        result = Extracted(body, kind, meta.get("title"), meta)
    text = normalize_text(result.text).strip()
    if len(text) > MAX_TEXT_CHARS:
        raise ExtractionError("too_large", f"extracted text exceeds {MAX_TEXT_CHARS} characters")
    if not text:
        raise ExtractionError("no_text", "document contains no text")
    result.text = text
    if result.title is None:
        m = re.search(r"^#\s+(.+)$", text, re.MULTILINE)
        if m:
            result.title = m.group(1).strip()[:300]
    return result
