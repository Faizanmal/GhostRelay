"""FastAPI application factory: health, readiness, info, request logging, problem details."""

from __future__ import annotations

import time
import uuid
from typing import TYPE_CHECKING

import structlog
from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from ghostrelay_api import __version__
from ghostrelay_api.config import Dependency, Settings, get_settings
from ghostrelay_api.identity.context import Clock, system_clock
from ghostrelay_api.identity.db import make_engine
from ghostrelay_api.identity.errors import ApiError
from ghostrelay_api.identity.ratelimit import AuthLimits
from ghostrelay_api.identity.routes import router as identity_router
from ghostrelay_api.knowledge.routes import router as knowledge_router
from ghostrelay_api.logs import configure_logging, get_logger
from ghostrelay_api.probes import Probe, check_dependencies
from ghostrelay_api.schemas import (
    InfoResponse,
    LivenessResponse,
    ProblemDetails,
    ReadinessResponse,
)
from ghostrelay_api.telemetry import setup_telemetry
from ghostrelay_api.tenancy.storage import TenantObjectStore

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable

    from sqlalchemy import Engine

PROBLEM_JSON = "application/problem+json"
log = get_logger("ghostrelay_api.http")


def _problem(status: int, title: str, code: str, detail: str | None = None) -> JSONResponse:
    body = ProblemDetails.model_validate(
        {"title": title, "status": status, "code": code, "detail": detail}
    )
    return JSONResponse(
        body.model_dump(exclude_none=True), status_code=status, media_type=PROBLEM_JSON
    )


def _object_store_factory(settings: Settings) -> Callable[[uuid.UUID], TenantObjectStore]:
    import boto3
    from botocore.config import Config as BotoConfig

    assert settings.s3_secret_key is not None  # noqa: S101 - guaranteed by config validation
    client = boto3.client(
        "s3",
        endpoint_url=settings.s3_endpoint_url,
        region_name=settings.s3_region,
        aws_access_key_id=settings.s3_access_key,
        aws_secret_access_key=settings.s3_secret_key.get_secret_value(),
        config=BotoConfig(s3={"addressing_style": "path"}, retries={"max_attempts": 3}),
    )
    return lambda workspace_id: TenantObjectStore(client, settings.s3_bucket, workspace_id)


def create_app(
    settings: Settings | None = None,
    probes: dict[Dependency, Probe] | None = None,
    *,
    engine: Engine | None = None,
    clock: Clock | None = None,
) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(settings)
    app = FastAPI(
        title="GhostRelay Hub API",
        version=__version__,
        docs_url="/docs" if settings.env.value in {"local", "test", "ci"} else None,
        redoc_url=None,
        openapi_url="/openapi.json",
    )
    app.state.settings = settings
    app.state.clock = clock or system_clock
    app.state.auth_limits = AuthLimits(
        failed_logins=settings.auth_rate_failed_logins_per_ip,
        signups=settings.auth_rate_signups_per_ip,
        window_seconds=settings.auth_rate_window_seconds,
    )
    if engine is None and Dependency.POSTGRES in settings.enabled_dependencies:
        assert settings.database_url is not None  # noqa: S101 - guaranteed by config validation
        engine = make_engine(settings.database_url.get_secret_value())
    app.state.engine = engine
    if Dependency.S3 in settings.enabled_dependencies:
        app.state.object_store = _object_store_factory(settings)

    if settings.cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origins,
            allow_methods=["GET", "POST", "PATCH", "DELETE"],
            allow_headers=["content-type", "x-request-id", "x-gr-csrf"],
            allow_credentials=True,
        )

    @app.exception_handler(ApiError)
    async def api_error_handler(_: Request, exc: ApiError) -> JSONResponse:
        response = _problem(exc.status, exc.title, exc.code, exc.detail)
        response.headers.update(exc.headers or {})
        return response

    app.include_router(identity_router)
    app.include_router(knowledge_router)

    @app.middleware("http")
    async def request_context(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        request_id = request.headers.get("x-request-id") or uuid.uuid4().hex
        structlog.contextvars.clear_contextvars()
        structlog.contextvars.bind_contextvars(request_id=request_id)
        started = time.perf_counter()
        try:
            response = await call_next(request)
        except Exception:
            log.exception("request_failed", method=request.method, path=request.url.path)
            response = _problem(500, "Internal Server Error", "Internal")
        response.headers["x-request-id"] = request_id
        response.headers.setdefault("x-content-type-options", "nosniff")
        log.info(
            "request",
            method=request.method,
            path=request.url.path,
            status=response.status_code,
            duration_ms=round((time.perf_counter() - started) * 1000, 2),
        )
        return response

    @app.exception_handler(RequestValidationError)
    async def validation_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
        # Report locations and messages only. Never echo submitted input.
        detail = "; ".join(
            f"{'.'.join(str(p) for p in e['loc'])}: {e['msg']}" for e in exc.errors()
        )
        return _problem(422, "Validation failed", "ValidationError", detail)

    @app.get("/health", response_model=LivenessResponse, tags=["system"], operation_id="getHealth")
    async def health() -> LivenessResponse:
        """Liveness. Never touches dependencies."""
        return LivenessResponse(service=settings.service_name, version=__version__)

    @app.get(
        "/ready",
        response_model=ReadinessResponse,
        responses={503: {"model": ReadinessResponse}},
        tags=["system"],
        operation_id="getReadiness",
    )
    async def ready() -> JSONResponse:
        """Readiness. Probes only the dependencies enabled for this run."""
        statuses = await check_dependencies(settings, probes)
        not_ready = any(s.state.value == "down" for s in statuses)
        body = ReadinessResponse(
            status="not_ready" if not_ready else "ready",
            service=settings.service_name,
            version=__version__,
            profile=settings.env.value,
            dependencies=statuses,
        )
        return JSONResponse(
            body.model_dump(by_alias=True, exclude_none=True, mode="json"),
            status_code=503 if not_ready else 200,
        )

    @app.get("/v1/info", response_model=InfoResponse, tags=["system"], operation_id="getInfo")
    async def info() -> InfoResponse:
        return InfoResponse(
            service=settings.service_name,
            version=__version__,
            profile=settings.env.value,
            enabled_dependencies=sorted(d.value for d in settings.enabled_dependencies),
        )

    setup_telemetry(app, settings)
    log.info("app_created", **settings.public_summary())
    return app
