"""Accounts, password login, web sessions and CSRF tokens (ADR 0020 decisions 4-5)."""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from sqlalchemy.exc import IntegrityError

from ghostrelay_api.identity import audit, crypto, passwords
from ghostrelay_api.identity.db import transaction
from ghostrelay_api.identity.errors import ApiError, conflict, invalid, policy, unauthenticated

if TYPE_CHECKING:
    from sqlalchemy import Engine

    from ghostrelay_api.config import Settings
    from ghostrelay_api.identity.context import RequestMeta
    from ghostrelay_api.identity.db import Tx

_EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,253}\.[^@\s]{2,63}$")
GENERIC_LOGIN_FAILURE = "invalid email or password"


def normalize_email(email: str) -> str:
    value = email.strip().lower()
    if not _EMAIL.fullmatch(value):
        raise invalid("email: invalid address")
    return value


@dataclass(frozen=True)
class IssuedSession:
    session_id: uuid.UUID
    token: str
    csrf_token: str
    absolute_expires_at: datetime


def csrf_token(settings: Settings, session_id: uuid.UUID) -> str:
    key = crypto.hmac_sha256(settings.kek_bytes(), b"ghostrelay/csrf/v1")
    return crypto.b64u(crypto.hmac_sha256(key, session_id.bytes))


def token_hash(token: str) -> bytes:
    return crypto.sha256(token.encode("utf-8"))


def create_session(
    tx: Tx, settings: Settings, user_id: uuid.UUID, method: str, meta: RequestMeta, now: datetime
) -> IssuedSession:
    session_id = uuid.uuid4()
    token = crypto.random_token(32)
    absolute = now + timedelta(hours=settings.session_absolute_hours)
    idle = min(absolute, now + timedelta(minutes=settings.session_idle_minutes))
    tx.run(
        "INSERT INTO sessions (id, user_id, token_hash, auth_method, created_at, last_seen_at, "
        "idle_expires_at, absolute_expires_at, ip, user_agent) "
        "VALUES (:id, :u, :h, :m, :now, :now, :idle, :abs, :ip, :ua)",
        {
            "id": session_id,
            "u": user_id,
            "h": token_hash(token),
            "m": method,
            "now": now,
            "idle": idle,
            "abs": absolute,
            "ip": meta.ip,
            "ua": (meta.user_agent or "")[:300] or None,
        },
    )
    return IssuedSession(session_id, token, csrf_token(settings, session_id), absolute)


def signup(
    tx: Tx,
    settings: Settings,
    *,
    email: str,
    password: str,
    display_name: str,
    meta: RequestMeta,
    now: datetime,
) -> tuple[uuid.UUID, IssuedSession]:
    if not settings.signup_enabled:
        raise policy("self-service signup is disabled")
    normalized = normalize_email(email)
    problems = passwords.password_problems(password, normalized)
    if problems:
        raise invalid("; ".join(problems))
    name = display_name.strip()
    if not 1 <= len(name) <= 120:
        raise invalid("display_name: must be 1-120 characters")
    if tx.one("SELECT 1 FROM auth_find_user_by_email(:e)", {"e": normalized}):
        raise conflict("an account with this email already exists")
    user_id = uuid.uuid4()
    tx.set_user(user_id)
    try:
        with tx.conn.begin_nested():
            tx.run(
                "INSERT INTO users (id, email, email_normalized, display_name, password_hash, created_at, updated_at) "
                "VALUES (:id, :email, :norm, :name, :hash, :now, :now)",
                {
                    "id": user_id,
                    "email": email.strip(),
                    "norm": normalized,
                    "name": name,
                    "hash": passwords.hash_password(password),
                    "now": now,
                },
            )
    except IntegrityError as exc:
        raise conflict("an account with this email already exists") from exc
    session = create_session(tx, settings, user_id, "password", meta, now)
    audit.record(
        tx,
        action="user.signup",
        meta=meta,
        now=now,
        actor_user_id=user_id,
        target_type="user",
        target_id=user_id,
    )
    return user_id, session


def login(
    engine: Engine,
    settings: Settings,
    *,
    email: str,
    password: str,
    meta: RequestMeta,
    now: datetime,
) -> tuple[uuid.UUID, IssuedSession]:
    try:
        normalized = normalize_email(email)
    except ApiError:
        passwords.verify_password(None, password)
        raise unauthenticated(GENERIC_LOGIN_FAILURE) from None
    with transaction(engine) as tx:
        row = tx.one("SELECT * FROM auth_find_user_by_email(:e)", {"e": normalized})
        locked = row is not None and row.locked_until is not None and row.locked_until > now
        ok = passwords.verify_password(None if row is None else row.password_hash, password)
        if row is not None and ok and not locked and row.status == "active":
            tx.set_user(row.id)
            if passwords.needs_rehash(row.password_hash):
                tx.run(
                    "UPDATE users SET password_hash = :h WHERE id = :id",
                    {"h": passwords.hash_password(password), "id": row.id},
                )
            tx.run(
                "UPDATE users SET failed_login_count = 0, locked_until = NULL, updated_at = :now WHERE id = :id",
                {"id": row.id, "now": now},
            )
            session = create_session(tx, settings, row.id, "password", meta, now)
            audit.record(
                tx,
                action="auth.login",
                meta=meta,
                now=now,
                actor_user_id=row.id,
                target_type="session",
                target_id=session.session_id,
            )
            return row.id, session
        # Failure path commits counters and audit before raising (separate from any caller tx).
        if row is not None:
            tx.set_user(row.id)
            failures = int(row.failed_login_count) + (0 if locked else 1)
            lock_until = (
                now + timedelta(minutes=settings.login_lockout_minutes)
                if failures >= settings.login_max_failures and not locked
                else row.locked_until
            )
            tx.run(
                "UPDATE users SET failed_login_count = :f, locked_until = :l, updated_at = :now WHERE id = :id",
                {"f": failures, "l": lock_until, "now": now, "id": row.id},
            )
            audit.record(
                tx,
                action="auth.login",
                meta=meta,
                now=now,
                actor_user_id=row.id,
                outcome="denied",
                details={
                    "reason": "locked" if locked else "bad_credentials" if not ok else "disabled"
                },
            )
    raise unauthenticated(GENERIC_LOGIN_FAILURE)


@dataclass(frozen=True)
class SessionInfo:
    session_id: uuid.UUID
    user_id: uuid.UUID


def resolve_session(tx: Tx, settings: Settings, token: str | None, now: datetime) -> SessionInfo:
    if not token or len(token) > 200:
        raise unauthenticated()
    row = tx.one("SELECT * FROM auth_resolve_session(:h)", {"h": token_hash(token)})
    if row is None or row.revoked_at is not None or row.user_status != "active":
        raise unauthenticated("session invalid or revoked")
    if now >= row.idle_expires_at or now >= row.absolute_expires_at:
        raise unauthenticated("session expired")
    tx.set_user(row.user_id)
    # Sliding idle expiry, throttled to one write per minute per session.
    tx.run(
        "UPDATE sessions SET last_seen_at = :now, idle_expires_at = LEAST(:idle, absolute_expires_at) "
        "WHERE id = :id AND last_seen_at < :threshold",
        {
            "now": now,
            "idle": now + timedelta(minutes=settings.session_idle_minutes),
            "id": row.session_id,
            "threshold": now - timedelta(seconds=60),
        },
    )
    return SessionInfo(row.session_id, row.user_id)


def revoke_session(tx: Tx, session_id: uuid.UUID, reason: str, now: datetime) -> bool:
    return (
        tx.run(
            "UPDATE sessions SET revoked_at = :now, revoked_reason = :r WHERE id = :id AND revoked_at IS NULL",
            {"now": now, "r": reason, "id": session_id},
        )
        == 1
    )


def revoke_other_sessions(tx: Tx, user_id: uuid.UUID, keep: uuid.UUID, now: datetime) -> int:
    return tx.run(
        "UPDATE sessions SET revoked_at = :now, revoked_reason = 'revoked_by_user' "
        "WHERE user_id = :u AND id <> :keep AND revoked_at IS NULL",
        {"now": now, "u": user_id, "keep": keep},
    )


def list_sessions(tx: Tx, user_id: uuid.UUID, now: datetime) -> list[dict[str, object]]:
    rows = tx.all(
        "SELECT id, auth_method, created_at, last_seen_at, idle_expires_at, absolute_expires_at, "
        "revoked_at, revoked_reason, ip, user_agent FROM sessions WHERE user_id = :u "
        "ORDER BY created_at DESC LIMIT 100",
        {"u": user_id},
    )
    result: list[dict[str, object]] = []
    for r in rows:
        active = r.revoked_at is None and now < r.idle_expires_at and now < r.absolute_expires_at
        result.append({**dict(r._mapping), "active": active})
    return result


def get_user(tx: Tx, user_id: uuid.UUID) -> dict[str, object]:
    row = tx.one(
        "SELECT id, email, display_name, status, created_at, (password_hash IS NOT NULL) AS has_password "
        "FROM users WHERE id = :id",
        {"id": user_id},
    )
    if row is None:
        raise unauthenticated()
    return dict(row._mapping)
