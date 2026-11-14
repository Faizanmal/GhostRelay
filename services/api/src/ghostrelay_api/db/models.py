"""SQLAlchemy models for the hub tier.

IMPORTANT: these tables are derived projections (INV-3). The signed ledger on nodes is the only
source of truth. Every table here must be rebuildable from ledger events, Automerge documents and
blobs. Never write facts here that exist nowhere else.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    BigInteger,
    DateTime,
    Index,
    Integer,
    LargeBinary,
    MetaData,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

NAMING_CONVENTION = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)


class HubEventMirror(Base):
    """Verified ledger event headers mirrored for fleet-wide queries. DERIVED, not authoritative."""

    __tablename__ = "hub_event_mirror"
    __table_args__ = (
        UniqueConstraint("device_id", "seq", name="uq_hub_event_mirror_device_seq"),
        Index("ix_hub_event_mirror_type_hlc", "type", "hlc_wall"),
        {
            "comment": "DERIVED mirror of ledger event headers. Rebuild from ledger. Not a source of truth."
        },
    )

    event_id: Mapped[bytes] = mapped_column(LargeBinary(32), primary_key=True)
    device_id: Mapped[bytes] = mapped_column(LargeBinary(32), nullable=False)
    seq: Mapped[int] = mapped_column(BigInteger, nullable=False)
    type: Mapped[str] = mapped_column(String(200), nullable=False)
    hlc_wall: Mapped[int] = mapped_column(BigInteger, nullable=False)
    hlc_ctr: Mapped[int] = mapped_column(Integer, nullable=False)
    header: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    verified: Mapped[bool] = mapped_column(nullable=False, default=False)
    ingested_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class KbChunk(Base):
    """Knowledge Hub chunk with optional embedding. DERIVED index (ADR 0002, INV-3)."""

    __tablename__ = "kb_chunks"
    __table_args__ = (
        UniqueConstraint(
            "source_ref", "ordinal", "embed_model", name="uq_kb_chunks_source_ordinal_model"
        ),
        {
            "comment": "DERIVED retrieval index. Rebuild from documents and blobs. Not a source of truth."
        },
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    source_ref: Mapped[str] = mapped_column(Text, nullable=False)
    source_hash: Mapped[bytes] = mapped_column(LargeBinary(32), nullable=False)
    ordinal: Mapped[int] = mapped_column(Integer, nullable=False)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    embed_model: Mapped[str] = mapped_column(String(200), nullable=False, server_default="")
    # Dimension is model-specific, so the column is unconstrained. Add per-model partial HNSW
    # indexes (with a cast to a fixed dimension) when the first embedding model is chosen.
    embedding: Mapped[list[float] | None] = mapped_column(Vector(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
