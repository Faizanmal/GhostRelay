-- Runs once when the data volume is first initialized.
-- Alembic migrations also create the extension (idempotent), so this is defense in depth.
CREATE EXTENSION IF NOT EXISTS vector;
