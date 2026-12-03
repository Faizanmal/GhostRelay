"""API errors rendered as RFC 9457 problem details. Messages never contain secrets or input echoes."""

from __future__ import annotations

from typing import Literal

ErrorCode = Literal[
    "ValidationError",
    "AuthzError",
    "IntegrityError",
    "ConflictError",
    "DependencyUnavailable",
    "PolicyDenied",
    "Internal",
]


class ApiError(Exception):
    def __init__(
        self,
        status: int,
        code: ErrorCode,
        title: str,
        detail: str | None = None,
        *,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(title)
        self.headers = headers
        self.status = status
        self.code = code
        self.title = title
        self.detail = detail


def unauthenticated(detail: str = "authentication required") -> ApiError:
    return ApiError(401, "AuthzError", "Unauthorized", detail)


def forbidden(detail: str = "missing permission") -> ApiError:
    return ApiError(403, "AuthzError", "Forbidden", detail)


def not_found(what: str = "resource") -> ApiError:
    # Used for both missing and foreign-tenant objects so existence is not revealed.
    return ApiError(404, "AuthzError", "Not Found", f"{what} not found")


def conflict(detail: str) -> ApiError:
    return ApiError(409, "ConflictError", "Conflict", detail)


def gone(detail: str) -> ApiError:
    return ApiError(410, "PolicyDenied", "Gone", detail)


def invalid(detail: str) -> ApiError:
    return ApiError(422, "ValidationError", "Validation failed", detail)


def policy(detail: str) -> ApiError:
    return ApiError(403, "PolicyDenied", "Policy denied", detail)


def unavailable(detail: str) -> ApiError:
    return ApiError(503, "DependencyUnavailable", "Service Unavailable", detail)
