"""ASGI entry point: `uvicorn ghostrelay_api.main:app`."""

from __future__ import annotations

from ghostrelay_api.app import create_app

app = create_app()
