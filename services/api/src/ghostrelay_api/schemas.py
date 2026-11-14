"""API schemas. These mirror packages/domain (Zod); contract tests keep them in sync."""

from __future__ import annotations

from enum import StrEnum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class CapabilityStatus(StrEnum):
    REAL = "REAL"
    SIMULATED = "SIMULATED"
    EXPERIMENTAL = "EXPERIMENTAL"
    UNIMPLEMENTED = "UNIMPLEMENTED"


class DependencyState(StrEnum):
    UP = "up"
    DEGRADED = "degraded"
    DOWN = "down"
    DISABLED = "disabled"


class DependencyStatus(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1)
    state: DependencyState
    capability: CapabilityStatus
    latency_ms: float | None = Field(default=None, ge=0, serialization_alias="latencyMs")
    detail: str | None = None


class LivenessResponse(BaseModel):
    status: Literal["ok"] = "ok"
    service: str
    version: str


class ReadinessResponse(BaseModel):
    status: Literal["ready", "not_ready"]
    service: str
    version: str
    profile: str
    dependencies: list[DependencyStatus]


class InfoResponse(BaseModel):
    service: str
    version: str
    profile: str
    enabled_dependencies: list[str] = Field(serialization_alias="enabledDependencies")
    capability: CapabilityStatus = CapabilityStatus.EXPERIMENTAL
    note: str = (
        "Hub-tier API. Data served here is derived and never a source of truth for ledger facts."
    )


class ProblemDetails(BaseModel):
    type: str = "about:blank"
    title: str
    status: int
    detail: str | None = None
    code: (
        Literal[
            "ValidationError",
            "AuthzError",
            "IntegrityError",
            "ConflictError",
            "DependencyUnavailable",
            "PolicyDenied",
            "Internal",
        ]
        | None
    ) = None
    instance: str | None = None
