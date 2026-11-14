"""Initial hub-tier schema: pgvector extension, event mirror, knowledge chunks.

All tables are DERIVED projections (ADR 0019, INV-3). The ledger on nodes is authoritative.

Revision ID: 0001
Revises:
Create Date: 2026-11-14 12:00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import pgvector.sqlalchemy
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0001"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS vector")

    op.create_table(
        "hub_event_mirror",
        sa.Column("event_id", sa.LargeBinary(length=32), nullable=False),
        sa.Column("device_id", sa.LargeBinary(length=32), nullable=False),
        sa.Column("seq", sa.BigInteger(), nullable=False),
        sa.Column("type", sa.String(length=200), nullable=False),
        sa.Column("hlc_wall", sa.BigInteger(), nullable=False),
        sa.Column("hlc_ctr", sa.Integer(), nullable=False),
        sa.Column("header", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("verified", sa.Boolean(), nullable=False),
        sa.Column(
            "ingested_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("event_id", name="pk_hub_event_mirror"),
        sa.UniqueConstraint("device_id", "seq", name="uq_hub_event_mirror_device_seq"),
        sa.CheckConstraint("length(event_id) = 32", name="ck_hub_event_mirror_event_id_len"),
        sa.CheckConstraint("length(device_id) = 32", name="ck_hub_event_mirror_device_id_len"),
        comment="DERIVED mirror of ledger event headers. Rebuild from ledger. Not a source of truth.",
    )
    op.create_index("ix_hub_event_mirror_type_hlc", "hub_event_mirror", ["type", "hlc_wall"])

    op.create_table(
        "kb_chunks",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("source_ref", sa.Text(), nullable=False),
        sa.Column("source_hash", sa.LargeBinary(length=32), nullable=False),
        sa.Column("ordinal", sa.Integer(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("embed_model", sa.String(length=200), server_default="", nullable=False),
        sa.Column("embedding", pgvector.sqlalchemy.Vector(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("id", name="pk_kb_chunks"),
        sa.UniqueConstraint(
            "source_ref", "ordinal", "embed_model", name="uq_kb_chunks_source_ordinal_model"
        ),
        comment="DERIVED retrieval index. Rebuild from documents and blobs. Not a source of truth.",
    )
    op.execute("CREATE INDEX ix_kb_chunks_fts ON kb_chunks USING gin (to_tsvector('simple', text))")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_kb_chunks_fts")
    op.drop_table("kb_chunks")
    op.drop_index("ix_hub_event_mirror_type_hlc", table_name="hub_event_mirror")
    op.drop_table("hub_event_mirror")
    # The vector extension is intentionally left installed: other databases objects may use it.
