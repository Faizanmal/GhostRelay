"""Request and response models for identity routes. Requests forbid unknown fields."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=False)


class SignupRequest(Strict):
    email: str = Field(min_length=3, max_length=320)
    password: str = Field(min_length=1, max_length=256)
    display_name: str = Field(min_length=1, max_length=120)


class LoginRequest(Strict):
    email: str = Field(min_length=1, max_length=320)
    password: str = Field(min_length=1, max_length=256)


class UserOut(BaseModel):
    id: uuid.UUID
    email: str
    display_name: str
    status: str
    has_password: bool
    created_at: datetime


class WorkspaceSummary(BaseModel):
    id: uuid.UUID
    slug: str
    name: str


class MeResponse(BaseModel):
    user: UserOut
    session_id: uuid.UUID
    csrf_token: str
    workspaces: list[WorkspaceSummary]


class AuthResponse(BaseModel):
    user_id: uuid.UUID
    csrf_token: str
    session_expires_at: datetime


class AuthConfig(BaseModel):
    signup_enabled: bool
    oidc_enabled: bool
    password_min_length: int


class CreateWorkspaceRequest(Strict):
    name: str = Field(min_length=1, max_length=120)
    slug: str = Field(min_length=3, max_length=40)


class UpdateWorkspaceRequest(Strict):
    name: str | None = Field(default=None, max_length=120)
    offline_grant_ttl_seconds: int | None = None


class WorkspaceDetail(BaseModel):
    id: uuid.UUID
    slug: str
    name: str
    status: str
    offline_grant_ttl_seconds: int
    revocation_epoch: int
    created_at: datetime
    my_roles: list[str]
    my_permissions: list[str]
    my_scoped_permissions: list[str]


class InviteRequest(Strict):
    email: str = Field(min_length=3, max_length=320)
    role: str = Field(min_length=2, max_length=40)
    resource_id: uuid.UUID | None = None


class InviteResponse(BaseModel):
    invitation_id: uuid.UUID
    token: str
    accept_path: str
    expires_at: datetime
    delivery: Literal["manual"] = "manual"


class MemberStatusRequest(Strict):
    status: Literal["active", "suspended"]


class BindingRequest(Strict):
    role: str = Field(min_length=2, max_length=40)
    resource_id: uuid.UUID | None = None


class ResourceRequest(Strict):
    type: Literal["site", "zone"]
    name: str = Field(min_length=1, max_length=120)
    parent_id: uuid.UUID | None = None


KeyStorage = Literal["webcrypto-nonextractable", "os-keystore", "hardware", "software"]


class EnrollmentRequest(Strict):
    public_key: str = Field(
        min_length=40, max_length=64, description="base64url raw Ed25519 public key (32 bytes)"
    )
    name: str = Field(min_length=1, max_length=80)
    platform: str = Field(min_length=1, max_length=80)
    key_storage: KeyStorage


class EnrollmentStart(BaseModel):
    enrollment_id: uuid.UUID
    challenge: str
    message: str = Field(
        description="base64url bytes the device must sign with Ed25519 (domain tag included)"
    )
    sas: str
    expires_at: datetime


class EnrollmentComplete(Strict):
    signature: str = Field(min_length=1, max_length=200)


class EnrollmentResult(BaseModel):
    device_id: uuid.UUID
    status: str


class DeviceActionRequest(Strict):
    action: Literal["approve", "suspend", "reactivate", "revoke"]
    reason: str | None = Field(default=None, max_length=300)


class GrantRequest(Strict):
    capabilities: list[str] | None = Field(default=None, max_length=64)
    ttl_seconds: int | None = None


class GrantResponse(BaseModel):
    grant_id: uuid.UUID
    token: str
    payload: dict[str, object]


class RevokeRequest(Strict):
    reason: str | None = Field(default=None, max_length=300)


class SignedDocument(BaseModel):
    token: str
    payload: dict[str, object]


class WorkspaceKey(BaseModel):
    kid: uuid.UUID
    alg: Literal["Ed25519"] = "Ed25519"
    public_key: str


class AuditReport(BaseModel):
    ok: bool
    events: int
    head_seq: int | None
    problems: list[str]


class PresignRequest(Strict):
    category: Literal["attachments", "evidence", "exports"]
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
