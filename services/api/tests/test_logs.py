from __future__ import annotations

import json
import logging
from typing import TYPE_CHECKING

import structlog

from ghostrelay_api.config import Settings
from ghostrelay_api.logs import configure_logging, get_logger

if TYPE_CHECKING:
    import pytest


def test_json_logs_are_structured_and_redact_secrets(capsys: pytest.CaptureFixture[str]) -> None:
    settings = Settings(_env_file=None, log_format="json", log_level="INFO")
    configure_logging(settings)
    structlog.contextvars.bind_contextvars(request_id="req-1")
    get_logger("test").info("hello", user="ada", password="hunter2", api_token="abc")
    logging.getLogger("stdlib").warning("from stdlib")
    structlog.contextvars.clear_contextvars()

    lines = [json.loads(line) for line in capsys.readouterr().out.strip().splitlines()]
    hello = next(line for line in lines if line["event"] == "hello")
    assert hello["request_id"] == "req-1"
    assert hello["level"] == "info"
    assert hello["password"] == "[redacted]"
    assert hello["api_token"] == "[redacted]"
    assert "hunter2" not in json.dumps(lines)
    assert any(line["event"] == "from stdlib" for line in lines)
    assert "timestamp" in hello
