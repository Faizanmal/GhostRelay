"""HTTP routes for identity, workspaces, members, devices, grants, sessions and audit."""

from __future__ import annotations

import json
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime
from typing import TYPE_CHECKING, Any

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import ValidationError

from ghostrelay_api.identity import (
    audit,
    auth,
    crypto,
    devices,
    grants,
    keys,
    members,
    oidc,
    workspaces,
)
from ghostrelay_api.identity.context import Principal, RequestMeta, system_clock
from ghostrelay_api.identity.db import Tx, transaction
from ghostrelay_api.identity.errors import ApiError, invalid, not_found, unavailable
from ghostrelay_api.identity.passwords import MIN_LENGTH
from ghostrelay_api.identity.ratelimit import AuthLimits
from ghostrelay_api.identity.schemas import (
    AuditReport,
    AuthConfig,
    AuthResponse,
    BindingRequest,
    CreateWorkspaceRequest,
    DeviceActionRequest,
    EnrollmentComplete,
    EnrollmentRequest,
    EnrollmentResult,
    EnrollmentStart,
    GrantRequest,
    GrantResponse,
    InviteRequest,
    InviteResponse,
    LoginRequest,
    MemberStatusRequest,
    MeResponse,
    PresignRequest,
    ResourceRequest,
    RevokeRequest,
    SignedDocument,
    SignupRequest,
    UpdateWorkspaceRequest,
    WorkspaceDetail,
    WorkspaceKey,
)

if TYPE_CHECKING:
    from sqlalchemy import Engine

    from ghostrelay_api.config import Settings

router = APIRouter(prefix="/v1")
UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


# ------------------------------------------------------------------ plumbing


def _settings(request: Request) -> Settings:
    settings: Settings = request.app.state.settings
    return settings


def _engine(request: Request) -> Engine:
    engine: Engine | None = getattr(request.app.state, "engine", None)
    if engine is None:
        raise unavailable(
            "identity requires PostgreSQL (enable 'postgres' in GR_ENABLED_DEPENDENCIES)"
        )
    return engine


def _now(request: Request) -> datetime:
    clock = getattr(request.app.state, "clock", system_clock)
    now: datetime = clock()
    return now


def _meta(request: Request) -> RequestMeta:
    ip = request.client.host if request.client else None
    if _settings(request).trust_proxy_headers:
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            ip = forwarded.split(",")[0].strip()[:64]
    return RequestMeta(ip, request.headers.get("user-agent"), request.headers.get("x-request-id"))


def _auth_limits(request: Request) -> AuthLimits:
    limits: AuthLimits = request.app.state.auth_limits
    return limits


def _rate_limited(retry_after: int) -> ApiError:
    return ApiError(
        429,
        "PolicyDenied",
        "Too Many Requests",
        f"too many attempts from this client; retry in {retry_after} s",
        headers={"retry-after": str(retry_after)},
    )


def _client_key(request: Request) -> str:
    return _meta(request).ip or "unknown"


def cookie_name(settings: Settings) -> str:
    return "__Host-gr_session" if settings.secure_cookies else "gr_session"


def _set_session_cookie(
    response: Response, settings: Settings, session: auth.IssuedSession
) -> None:
    response.set_cookie(
        cookie_name(settings),
        session.token,
        httponly=True,
        secure=settings.secure_cookies,
        samesite="lax",
        path="/",
        max_age=settings.session_absolute_hours * 3600,
    )


@contextmanager
def _deferred(engine: Engine) -> Iterator[Tx]:
    """Transaction that commits even when a DeferredError is raised, then re-raises its ApiError."""
    error: ApiError | None = None
    with transaction(engine) as tx:
        try:
            yield tx
        except devices.DeferredError as deferred:
            error = deferred.error
    if error is not None:
        raise error


@contextmanager
def session_tx(request: Request, *, csrf: bool = True) -> Iterator[tuple[Tx, Principal, datetime]]:
    settings = _settings(request)
    now = _now(request)
    with _deferred(_engine(request)) as tx:
        info = auth.resolve_session(tx, settings, request.cookies.get(cookie_name(settings)), now)
        if csrf and request.method in UNSAFE_METHODS:
            supplied = request.headers.get("x-gr-csrf", "")
            if not crypto.constant_time_equal(supplied, auth.csrf_token(settings, info.session_id)):
                raise ApiError(403, "AuthzError", "Forbidden", "missing or invalid CSRF token")
        yield tx, Principal(info.user_id, info.session_id), now


async def raw_body(request: Request) -> bytes:
    body = await request.body()
    if len(body) > 64 * 1024:
        raise invalid("request body too large")
    return body


def _parse[T](model: type[T], body: bytes) -> T:
    try:
        return model.model_validate_json(body or b"{}")  # type: ignore[attr-defined, no-any-return]
    except ValidationError as exc:
        raise invalid(
            "; ".join(f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors())
        ) from None


@contextmanager
def device_tx(
    request: Request, body: bytes
) -> Iterator[tuple[Tx, devices.DeviceIdentity, datetime]]:
    settings = _settings(request)
    now = _now(request)
    path = request.url.path + (f"?{request.url.query}" if request.url.query else "")
    with transaction(_engine(request)) as tx:
        identity = devices.authenticate_device_request(
            tx,
            settings,
            headers={k.lower(): v for k, v in request.headers.items()},
            method=request.method,
            path_with_query=path,
            body=body,
            now=now,
        )
        yield tx, identity, now


# ------------------------------------------------------------------ auth


@router.get("/auth/config", response_model=AuthConfig, tags=["auth"], operation_id="getAuthConfig")
def auth_config(request: Request) -> AuthConfig:
    s = _settings(request)
    return AuthConfig(
        signup_enabled=s.signup_enabled, oidc_enabled=s.oidc_enabled, password_min_length=MIN_LENGTH
    )


@router.post(
    "/auth/signup",
    response_model=AuthResponse,
    status_code=201,
    tags=["auth"],
    operation_id="signup",
)
def signup(body: SignupRequest, request: Request, response: Response) -> AuthResponse:
    settings = _settings(request)
    key, now = _client_key(request), _now(request)
    limiter = _auth_limits(request).signups
    if (wait := limiter.blocked(key, now)) is not None:
        raise _rate_limited(wait)
    limiter.hit(key, now)
    with transaction(_engine(request)) as tx:
        user_id, session = auth.signup(
            tx,
            settings,
            email=body.email,
            password=body.password,
            display_name=body.display_name,
            meta=_meta(request),
            now=_now(request),
        )
    _set_session_cookie(response, settings, session)
    return AuthResponse(
        user_id=user_id,
        csrf_token=session.csrf_token,
        session_expires_at=session.absolute_expires_at,
    )


@router.post("/auth/login", response_model=AuthResponse, tags=["auth"], operation_id="login")
def login(body: LoginRequest, request: Request, response: Response) -> AuthResponse:
    settings = _settings(request)
    key, now = _client_key(request), _now(request)
    limiter = _auth_limits(request).failed_logins
    # Checked before the password, so a blocked client learns nothing about any account.
    if (wait := limiter.blocked(key, now)) is not None:
        raise _rate_limited(wait)
    try:
        user_id, session = auth.login(
            _engine(request),
            settings,
            email=body.email,
            password=body.password,
            meta=_meta(request),
            now=now,
        )
    except ApiError as exc:
        if exc.status == 401:
            limiter.hit(key, now)
        raise
    _set_session_cookie(response, settings, session)
    return AuthResponse(
        user_id=user_id,
        csrf_token=session.csrf_token,
        session_expires_at=session.absolute_expires_at,
    )


@router.post("/auth/logout", status_code=204, tags=["auth"], operation_id="logout")
def logout(request: Request, response: Response) -> None:
    with session_tx(request) as (tx, principal, now):
        assert principal.session_id is not None  # noqa: S101
        auth.revoke_session(tx, principal.session_id, "logout", now)
        audit.record(
            tx,
            action="auth.logout",
            meta=_meta(request),
            now=now,
            actor_user_id=principal.user_id,
            target_type="session",
            target_id=principal.session_id,
        )
    response.delete_cookie(cookie_name(_settings(request)), path="/")


@router.get("/auth/me", response_model=MeResponse, tags=["auth"], operation_id="getMe")
def me(request: Request) -> dict[str, Any]:
    with session_tx(request) as (tx, principal, _now):
        assert principal.session_id is not None  # noqa: S101
        return {
            "user": auth.get_user(tx, principal.user_id),
            "session_id": principal.session_id,
            "csrf_token": auth.csrf_token(_settings(request), principal.session_id),
            "workspaces": workspaces.list_my_workspaces(tx, principal.user_id),
        }


@router.get("/auth/sessions", tags=["sessions"], operation_id="listSessions")
def list_sessions(request: Request) -> list[dict[str, Any]]:
    with session_tx(request) as (tx, principal, now):
        rows = auth.list_sessions(tx, principal.user_id, now)
        return [{**r, "current": r["id"] == principal.session_id} for r in rows]


@router.delete(
    "/auth/sessions/{session_id}", status_code=204, tags=["sessions"], operation_id="revokeSession"
)
def revoke_session(session_id: uuid.UUID, request: Request) -> None:
    with session_tx(request) as (tx, principal, now):
        if not auth.revoke_session(tx, session_id, "revoked_by_user", now):
            raise not_found("active session")
        audit.record(
            tx,
            action="session.revoked",
            meta=_meta(request),
            now=now,
            actor_user_id=principal.user_id,
            target_type="session",
            target_id=session_id,
        )


@router.post("/auth/sessions/revoke-others", tags=["sessions"], operation_id="revokeOtherSessions")
def revoke_other_sessions(request: Request) -> dict[str, int]:
    with session_tx(request) as (tx, principal, now):
        assert principal.session_id is not None  # noqa: S101
        count = auth.revoke_other_sessions(tx, principal.user_id, principal.session_id, now)
        audit.record(
            tx,
            action="session.revoked_others",
            meta=_meta(request),
            now=now,
            actor_user_id=principal.user_id,
            details={"count": count},
        )
        return {"revoked": count}


def _oidc_client(request: Request) -> oidc.OidcClient:
    client: oidc.OidcClient | None = getattr(request.app.state, "oidc", None)
    if client is None:
        client = oidc.OidcClient(_settings(request), getattr(request.app.state, "oidc_http", None))
        request.app.state.oidc = client
    return client


@router.get("/auth/oidc/login", tags=["auth"], operation_id="oidcLogin", status_code=302)
def oidc_login(
    request: Request, next: str = Query(default="/workspaces", max_length=500)
) -> RedirectResponse:
    client = _oidc_client(request)
    with transaction(_engine(request)) as tx:
        url = client.authorization_url(tx, next_path=next, now=_now(request))
    return RedirectResponse(url, status_code=302)


@router.get("/auth/oidc/callback", tags=["auth"], operation_id="oidcCallback", status_code=302)
def oidc_callback(
    request: Request, code: str = Query(max_length=2048), state: str = Query(max_length=200)
) -> RedirectResponse:
    settings = _settings(request)
    client = _oidc_client(request)
    with transaction(_engine(request)) as tx:
        _user, session, next_path = client.complete(
            tx, code=code, state=state, meta=_meta(request), now=_now(request)
        )
    redirect = RedirectResponse(next_path, status_code=302)
    _set_session_cookie(redirect, settings, session)
    return redirect


# ------------------------------------------------------------------ workspaces


@router.post(
    "/workspaces",
    status_code=201,
    response_model=WorkspaceDetail,
    tags=["workspaces"],
    operation_id="createWorkspace",
)
def create_workspace(body: CreateWorkspaceRequest, request: Request) -> dict[str, Any]:
    settings = _settings(request)
    with session_tx(request) as (tx, principal, now):
        workspace_id = workspaces.create_workspace(
            tx,
            settings,
            user_id=principal.user_id,
            name=body.name,
            slug=body.slug,
            meta=_meta(request),
            now=now,
        )
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        return workspaces.get_workspace(tx, ctx)


@router.get("/workspaces", tags=["workspaces"], operation_id="listWorkspaces")
def list_workspaces(request: Request) -> list[dict[str, Any]]:
    with session_tx(request) as (tx, principal, _n):
        return workspaces.list_my_workspaces(tx, principal.user_id)


@router.get(
    "/workspaces/{workspace_id}",
    response_model=WorkspaceDetail,
    tags=["workspaces"],
    operation_id="getWorkspace",
)
def get_workspace(workspace_id: uuid.UUID, request: Request) -> dict[str, Any]:
    with session_tx(request) as (tx, principal, _n):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        ctx.require("workspace:read")
        return workspaces.get_workspace(tx, ctx)


@router.patch(
    "/workspaces/{workspace_id}",
    response_model=WorkspaceDetail,
    tags=["workspaces"],
    operation_id="updateWorkspace",
)
def update_workspace(
    workspace_id: uuid.UUID, body: UpdateWorkspaceRequest, request: Request
) -> dict[str, Any]:
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        workspaces.update_workspace(
            tx,
            _settings(request),
            ctx,
            name=body.name,
            ttl=body.offline_grant_ttl_seconds,
            meta=_meta(request),
            now=now,
        )
        return workspaces.get_workspace(tx, ctx)


@router.get(
    "/workspaces/{workspace_id}/onboarding", tags=["workspaces"], operation_id="getOnboarding"
)
def get_onboarding(workspace_id: uuid.UUID, request: Request) -> dict[str, Any]:
    with session_tx(request) as (tx, principal, _n):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        return workspaces.onboarding(tx, ctx)


@router.get(
    "/workspaces/{workspace_id}/keys",
    response_model=list[WorkspaceKey],
    tags=["workspaces"],
    operation_id="listWorkspaceKeys",
)
def list_keys(workspace_id: uuid.UUID, request: Request) -> list[WorkspaceKey]:
    with session_tx(request) as (tx, principal, _n):
        workspaces.load_context(tx, principal.user_id, workspace_id).require("workspace:read")
        return [
            WorkspaceKey(kid=k, public_key=crypto.b64u(v))
            for k, v in keys.public_keys(tx, workspace_id).items()
        ]


@router.post(
    "/workspaces/{workspace_id}/keys/rotate",
    response_model=list[WorkspaceKey],
    tags=["workspaces"],
    operation_id="rotateWorkspaceKey",
)
def rotate_key(workspace_id: uuid.UUID, request: Request) -> list[WorkspaceKey]:
    settings = _settings(request)
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        ctx.require("workspace:manage")
        kid = keys.rotate_workspace_key(tx, workspace_id, settings.kek_bytes(), now)
        audit.record(
            tx,
            action="workspace.key_rotated",
            meta=_meta(request),
            now=now,
            workspace_id=workspace_id,
            actor_user_id=principal.user_id,
            target_type="workspace_key",
            target_id=kid,
            signer=workspaces.signer(tx, settings, workspace_id),
        )
        return [
            WorkspaceKey(kid=k, public_key=crypto.b64u(v))
            for k, v in keys.public_keys(tx, workspace_id).items()
        ]


# ------------------------------------------------------------------ members, roles, resources


@router.get("/workspaces/{workspace_id}/members", tags=["members"], operation_id="listMembers")
def list_members(workspace_id: uuid.UUID, request: Request) -> list[dict[str, Any]]:
    with session_tx(request) as (tx, principal, _n):
        return members.list_members(
            tx, workspaces.load_context(tx, principal.user_id, workspace_id)
        )


@router.patch(
    "/workspaces/{workspace_id}/members/{membership_id}",
    status_code=204,
    tags=["members"],
    operation_id="setMemberStatus",
)
def set_member_status(
    workspace_id: uuid.UUID, membership_id: uuid.UUID, body: MemberStatusRequest, request: Request
) -> None:
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        members.set_member_status(
            tx, _settings(request), ctx, membership_id, body.status, _meta(request), now
        )


@router.delete(
    "/workspaces/{workspace_id}/members/{membership_id}",
    status_code=204,
    tags=["members"],
    operation_id="removeMember",
)
def remove_member(workspace_id: uuid.UUID, membership_id: uuid.UUID, request: Request) -> None:
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        members.remove_member(tx, _settings(request), ctx, membership_id, _meta(request), now)


@router.post(
    "/workspaces/{workspace_id}/members/{membership_id}/bindings",
    status_code=201,
    tags=["members"],
    operation_id="addRoleBinding",
)
def add_binding(
    workspace_id: uuid.UUID, membership_id: uuid.UUID, body: BindingRequest, request: Request
) -> dict[str, uuid.UUID]:
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        binding = members.add_binding(
            tx,
            _settings(request),
            ctx,
            membership_id,
            body.role,
            body.resource_id,
            _meta(request),
            now,
        )
        return {"binding_id": binding}


@router.delete(
    "/workspaces/{workspace_id}/bindings/{binding_id}",
    status_code=204,
    tags=["members"],
    operation_id="removeRoleBinding",
)
def remove_binding(workspace_id: uuid.UUID, binding_id: uuid.UUID, request: Request) -> None:
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        members.remove_binding(tx, _settings(request), ctx, binding_id, _meta(request), now)


@router.get("/workspaces/{workspace_id}/roles", tags=["members"], operation_id="listRoles")
def list_roles(workspace_id: uuid.UUID, request: Request) -> list[dict[str, Any]]:
    with session_tx(request) as (tx, principal, _n):
        return members.list_roles(tx, workspaces.load_context(tx, principal.user_id, workspace_id))


@router.get("/permissions", tags=["members"], operation_id="listPermissions")
def list_permissions(request: Request) -> list[dict[str, Any]]:
    with session_tx(request) as (tx, _p, _n):
        return members.list_permissions(tx)


@router.get(
    "/workspaces/{workspace_id}/resources", tags=["resources"], operation_id="listResources"
)
def list_resources(workspace_id: uuid.UUID, request: Request) -> list[dict[str, Any]]:
    with session_tx(request) as (tx, principal, _n):
        return members.list_resources(
            tx, workspaces.load_context(tx, principal.user_id, workspace_id)
        )


@router.post(
    "/workspaces/{workspace_id}/resources",
    status_code=201,
    tags=["resources"],
    operation_id="createResource",
)
def create_resource(
    workspace_id: uuid.UUID, body: ResourceRequest, request: Request
) -> dict[str, uuid.UUID]:
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        rid = members.create_resource(
            tx,
            _settings(request),
            ctx,
            type_=body.type,
            name=body.name,
            parent_id=body.parent_id,
            meta=_meta(request),
            now=now,
        )
        return {"id": rid}


# ------------------------------------------------------------------ invitations


@router.post(
    "/workspaces/{workspace_id}/invitations",
    status_code=201,
    response_model=InviteResponse,
    tags=["invitations"],
    operation_id="createInvitation",
)
def create_invitation(
    workspace_id: uuid.UUID, body: InviteRequest, request: Request
) -> InviteResponse:
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        inv_id, token, expires = members.create_invitation(
            tx,
            _settings(request),
            ctx,
            email=body.email,
            role_key=body.role,
            resource_id=body.resource_id,
            meta=_meta(request),
            now=now,
        )
        return InviteResponse(
            invitation_id=inv_id, token=token, accept_path=f"/invite/{token}", expires_at=expires
        )


@router.get(
    "/workspaces/{workspace_id}/invitations", tags=["invitations"], operation_id="listInvitations"
)
def list_invitations(workspace_id: uuid.UUID, request: Request) -> list[dict[str, Any]]:
    with session_tx(request) as (tx, principal, now):
        return members.list_invitations(
            tx, workspaces.load_context(tx, principal.user_id, workspace_id), now
        )


@router.delete(
    "/workspaces/{workspace_id}/invitations/{invitation_id}",
    status_code=204,
    tags=["invitations"],
    operation_id="revokeInvitation",
)
def revoke_invitation(workspace_id: uuid.UUID, invitation_id: uuid.UUID, request: Request) -> None:
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        members.revoke_invitation(tx, _settings(request), ctx, invitation_id, _meta(request), now)


@router.get("/invitations/{token}", tags=["invitations"], operation_id="previewInvitation")
def preview_invitation(token: str, request: Request) -> dict[str, Any]:
    if len(token) > 100:
        raise not_found("invitation")
    with transaction(_engine(request)) as tx:
        return members.preview_invitation(tx, token, _now(request))


@router.post("/invitations/{token}/accept", tags=["invitations"], operation_id="acceptInvitation")
def accept_invitation(token: str, request: Request) -> dict[str, uuid.UUID]:
    if len(token) > 100:
        raise not_found("invitation")
    with session_tx(request) as (tx, principal, now):
        workspace_id = members.accept_invitation(
            tx,
            _settings(request),
            token=token,
            user_id=principal.user_id,
            meta=_meta(request),
            now=now,
        )
        return {"workspace_id": workspace_id}


# ------------------------------------------------------------------ devices


@router.post(
    "/workspaces/{workspace_id}/devices/enrollments",
    status_code=201,
    response_model=EnrollmentStart,
    tags=["devices"],
    operation_id="startDeviceEnrollment",
)
def start_enrollment(
    workspace_id: uuid.UUID, body: EnrollmentRequest, request: Request
) -> dict[str, Any]:
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        return devices.start_enrollment(
            tx,
            _settings(request),
            ctx,
            public_key_b64=body.public_key,
            name=body.name,
            platform=body.platform,
            key_storage=body.key_storage,
            now=now,
        )


@router.post(
    "/workspaces/{workspace_id}/devices/enrollments/{enrollment_id}/complete",
    response_model=EnrollmentResult,
    tags=["devices"],
    operation_id="completeDeviceEnrollment",
)
def complete_enrollment(
    workspace_id: uuid.UUID, enrollment_id: uuid.UUID, body: EnrollmentComplete, request: Request
) -> dict[str, Any]:
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        return devices.complete_enrollment(
            tx,
            _settings(request),
            ctx,
            enrollment_id=enrollment_id,
            signature_b64=body.signature,
            meta=_meta(request),
            now=now,
        )


@router.get("/workspaces/{workspace_id}/devices", tags=["devices"], operation_id="listDevices")
def list_devices(workspace_id: uuid.UUID, request: Request) -> list[dict[str, Any]]:
    with session_tx(request) as (tx, principal, _n):
        return devices.list_devices(
            tx, workspaces.load_context(tx, principal.user_id, workspace_id)
        )


@router.post(
    "/workspaces/{workspace_id}/devices/{device_id}/actions",
    tags=["devices"],
    operation_id="changeDeviceState",
)
def device_action(
    workspace_id: uuid.UUID, device_id: uuid.UUID, body: DeviceActionRequest, request: Request
) -> dict[str, str]:
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        status = devices.change_device_state(
            tx,
            _settings(request),
            ctx,
            device_id=device_id,
            action=body.action,
            reason=body.reason,
            meta=_meta(request),
            now=now,
        )
        return {"status": status}


# ------------------------------------------------------------------ grants and revocations


@router.post(
    "/device/grants",
    status_code=201,
    response_model=GrantResponse,
    tags=["device"],
    operation_id="issueOfflineGrant",
)
def issue_grant(request: Request, body: bytes = Depends(raw_body)) -> dict[str, Any]:
    payload = _parse(GrantRequest, body)
    with device_tx(request, body) as (tx, identity, now):
        ctx = workspaces.load_context(tx, identity.user_id, identity.workspace_id)
        return grants.issue_grant(
            tx,
            _settings(request),
            ctx,
            identity,
            requested=payload.capabilities,
            ttl_seconds=payload.ttl_seconds,
            meta=_meta(request),
            now=now,
        )


@router.get("/device/whoami", tags=["device"], operation_id="deviceWhoAmI")
def device_whoami(request: Request, body: bytes = Depends(raw_body)) -> dict[str, Any]:
    with device_tx(request, body) as (_tx, identity, _now):
        return {
            "workspace_id": identity.workspace_id,
            "device_id": identity.device_id,
            "user_id": identity.user_id,
        }


@router.get(
    "/device/revocations",
    response_model=SignedDocument,
    tags=["device"],
    operation_id="deviceRevocations",
)
def device_revocations(request: Request, body: bytes = Depends(raw_body)) -> dict[str, Any]:
    with device_tx(request, body) as (tx, identity, now):
        ctx = workspaces.load_context(tx, identity.user_id, identity.workspace_id)
        return grants.revocation_list(tx, _settings(request), ctx, now)


@router.get("/workspaces/{workspace_id}/grants", tags=["grants"], operation_id="listGrants")
def list_grants(workspace_id: uuid.UUID, request: Request) -> list[dict[str, Any]]:
    with session_tx(request) as (tx, principal, now):
        return grants.list_grants(
            tx, workspaces.load_context(tx, principal.user_id, workspace_id), now
        )


@router.post(
    "/workspaces/{workspace_id}/grants/{grant_id}/revoke",
    status_code=204,
    tags=["grants"],
    operation_id="revokeGrant",
)
def revoke_grant(
    workspace_id: uuid.UUID, grant_id: uuid.UUID, body: RevokeRequest, request: Request
) -> None:
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        grants.revoke_grant(tx, _settings(request), ctx, grant_id, body.reason, _meta(request), now)


@router.get(
    "/workspaces/{workspace_id}/revocations",
    response_model=SignedDocument,
    tags=["grants"],
    operation_id="getRevocationList",
)
def get_revocations(workspace_id: uuid.UUID, request: Request) -> dict[str, Any]:
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        ctx.require("workspace:read")
        return grants.revocation_list(tx, _settings(request), ctx, now)


# ------------------------------------------------------------------ audit and storage


@router.get("/workspaces/{workspace_id}/audit", tags=["audit"], operation_id="listAuditEvents")
def list_audit(
    workspace_id: uuid.UUID,
    request: Request,
    limit: int = Query(default=50, ge=1, le=200),
    before: int | None = Query(default=None, ge=1),
) -> list[dict[str, Any]]:
    with session_tx(request) as (tx, principal, _n):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        ctx.require("audit:read")
        rows = tx.all(
            "SELECT a.seq, a.action, a.outcome, a.actor_user_id, u.display_name AS actor_name, a.actor_device_id, "
            "a.target_type, a.target_id, a.details, a.ip, a.created_at, a.hash, a.signature IS NOT NULL AS signed "
            "FROM audit_events a LEFT JOIN users u ON u.id = a.actor_user_id WHERE a.chain = :c "
            "AND (CAST(:before AS bigint) IS NULL OR a.seq < :before) ORDER BY a.seq DESC LIMIT :l",
            {"c": audit.chain_for(workspace_id), "before": before, "l": limit},
        )
        return [{**dict(r._mapping), "hash": crypto.b64u(bytes(r.hash))} for r in rows]


@router.get(
    "/workspaces/{workspace_id}/audit/verify",
    response_model=AuditReport,
    tags=["audit"],
    operation_id="verifyAuditChain",
)
def verify_audit(workspace_id: uuid.UUID, request: Request) -> AuditReport:
    with session_tx(request) as (tx, principal, _n):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        ctx.require("audit:read")
        report = audit.verify_chain(tx, workspace_id, keys.public_keys(tx, workspace_id))
        return AuditReport(
            ok=report.ok, events=report.events, head_seq=report.head_seq, problems=report.problems
        )


@router.post(
    "/workspaces/{workspace_id}/storage/presign", tags=["storage"], operation_id="presignUpload"
)
def presign_upload(
    workspace_id: uuid.UUID, body: PresignRequest, request: Request
) -> dict[str, str]:
    store_factory = getattr(request.app.state, "object_store", None)
    if store_factory is None:
        raise unavailable("object storage is not enabled (GR_ENABLED_DEPENDENCIES must include s3)")
    with session_tx(request) as (tx, principal, _n):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        ctx.require("blobs:write")
        store = store_factory(workspace_id)
        return {
            "key": store.content_key(body.category, body.sha256),
            "url": store.presign_put(body.category, body.sha256),
        }


def json_safe(value: Any) -> str:
    return json.dumps(value, default=str)
