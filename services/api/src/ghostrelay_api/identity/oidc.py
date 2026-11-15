"""Optional OIDC login: Authorization Code + PKCE (S256), single-use state, nonce, JWKS-verified ID token.

EXPERIMENTAL until exercised against a real identity provider (capability matrix).
"""

from __future__ import annotations

import base64
import time
import uuid
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any
from urllib.parse import urlencode

import httpx
import jwt

from ghostrelay_api.identity import audit, crypto
from ghostrelay_api.identity.auth import IssuedSession, create_session, normalize_email
from ghostrelay_api.identity.errors import ApiError, unauthenticated, unavailable

if TYPE_CHECKING:
    from ghostrelay_api.config import Settings
    from ghostrelay_api.identity.context import RequestMeta
    from ghostrelay_api.identity.db import Tx

ALLOWED_ALGORITHMS = ["RS256", "ES256", "EdDSA"]
STATE_TTL = timedelta(minutes=10)


def safe_next_path(value: str | None) -> str:
    """Only same-site relative paths, never `//host` or schemes (open-redirect guard)."""
    if (
        not value
        or not value.startswith("/")
        or value.startswith("//")
        or "\\" in value
        or "\n" in value
    ):
        return "/workspaces"
    return value[:500]


class OidcClient:
    def __init__(self, settings: Settings, http: httpx.Client | None = None) -> None:
        if not settings.oidc_enabled:
            raise unavailable("OIDC is not configured")
        self.settings = settings
        self.http = http or httpx.Client(timeout=5.0)
        self._discovery: dict[str, Any] | None = None
        self._discovered_at = 0.0

    def discovery(self) -> dict[str, Any]:
        if self._discovery is None or time.monotonic() - self._discovered_at > 3600:
            issuer = (self.settings.oidc_issuer or "").rstrip("/")
            try:
                response = self.http.get(f"{issuer}/.well-known/openid-configuration")
                response.raise_for_status()
            except httpx.HTTPError as exc:
                raise unavailable("identity provider discovery failed") from exc
            doc = response.json()
            if doc.get("issuer", "").rstrip("/") != issuer:
                raise unavailable("identity provider issuer mismatch")
            self._discovery = doc
            self._discovered_at = time.monotonic()
        return self._discovery

    def authorization_url(self, tx: Tx, *, next_path: str, now: datetime) -> str:
        doc = self.discovery()
        state = crypto.random_token(32)
        nonce = crypto.random_token(24)
        verifier = crypto.random_token(48)
        challenge = base64.urlsafe_b64encode(crypto.sha256(verifier.encode())).rstrip(b"=").decode()
        tx.run(
            "INSERT INTO oidc_states (state_hash, nonce, code_verifier, next_path, created_at, expires_at) "
            "VALUES (:h, :n, :v, :p, :now, :exp)",
            {
                "h": crypto.sha256(state.encode()),
                "n": nonce,
                "v": verifier,
                "p": safe_next_path(next_path),
                "now": now,
                "exp": now + STATE_TTL,
            },
        )
        params = {
            "response_type": "code",
            "client_id": self.settings.oidc_client_id,
            "redirect_uri": self.settings.oidc_redirect_uri,
            "scope": self.settings.oidc_scopes,
            "state": state,
            "nonce": nonce,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
        }
        return f"{doc['authorization_endpoint']}?{urlencode(params)}"

    def _id_token_claims(self, id_token: str, nonce: str) -> dict[str, Any]:
        doc = self.discovery()
        try:
            jwks = self.http.get(doc["jwks_uri"]).json()
            header = jwt.get_unverified_header(id_token)
            keyset = jwt.PyJWKSet.from_dict(jwks)
            key = next((k for k in keyset.keys if k.key_id == header.get("kid")), None)
            if key is None:
                raise unauthenticated("ID token signed with an unknown key")
            claims: dict[str, Any] = jwt.decode(
                id_token,
                key=key,
                algorithms=ALLOWED_ALGORITHMS,
                audience=self.settings.oidc_client_id,
                issuer=doc["issuer"],
                options={"require": ["exp", "iat", "iss", "aud", "sub", "nonce"]},
                leeway=60,
            )
        except (jwt.PyJWTError, httpx.HTTPError, KeyError, ValueError) as exc:
            raise unauthenticated("ID token validation failed") from exc
        if not crypto.constant_time_equal(str(claims.get("nonce", "")), nonce):
            raise unauthenticated("ID token nonce mismatch")
        return claims

    def complete(
        self,
        tx: Tx,
        *,
        code: str,
        state: str,
        meta: RequestMeta,
        now: datetime,
    ) -> tuple[uuid.UUID, IssuedSession, str]:
        row = tx.one(
            "UPDATE oidc_states SET used_at = :now WHERE state_hash = :h AND used_at IS NULL AND expires_at > :now "
            "RETURNING nonce, code_verifier, next_path",
            {"now": now, "h": crypto.sha256(state.encode())},
        )
        if row is None:
            raise unauthenticated("login state is invalid, expired or already used")
        doc = self.discovery()
        data = {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": self.settings.oidc_redirect_uri,
            "client_id": self.settings.oidc_client_id,
            "code_verifier": row.code_verifier,
        }
        if self.settings.oidc_client_secret is not None:
            data["client_secret"] = self.settings.oidc_client_secret.get_secret_value()
        try:
            response = self.http.post(doc["token_endpoint"], data=data)
            response.raise_for_status()
            id_token = response.json()["id_token"]
        except (httpx.HTTPError, KeyError, ValueError) as exc:
            raise unauthenticated("code exchange failed") from exc
        claims = self._id_token_claims(id_token, row.nonce)
        user_id = self._link_user(tx, claims, now)
        session = create_session(tx, self.settings, user_id, "oidc", meta, now)
        audit.record(
            tx,
            action="auth.login",
            meta=meta,
            now=now,
            actor_user_id=user_id,
            target_type="session",
            target_id=session.session_id,
            details={"method": "oidc", "issuer": str(claims["iss"])},
        )
        return user_id, session, row.next_path

    def _link_user(self, tx: Tx, claims: dict[str, Any], now: datetime) -> uuid.UUID:
        provider, subject = str(claims["iss"]), str(claims["sub"])
        existing = tx.scalar("SELECT auth_find_identity(:p, :s)", {"p": provider, "s": subject})
        if existing is not None:
            tx.set_user(existing)
            status = tx.scalar("SELECT status FROM users WHERE id = :u", {"u": existing})
            if status != "active":
                raise unauthenticated("account disabled")
            return uuid.UUID(str(existing))
        email = claims.get("email")
        if not isinstance(email, str):
            raise ApiError(
                422,
                "ValidationError",
                "Validation failed",
                "identity provider did not return an email",
            )
        normalized = normalize_email(email)
        user = tx.one("SELECT id FROM auth_find_user_by_email(:e)", {"e": normalized})
        if user is not None:
            if claims.get("email_verified") is not True:
                raise unauthenticated(
                    "an account with this email exists; the provider did not verify the email"
                )
            user_id = uuid.UUID(str(user.id))
            tx.set_user(user_id)
        else:
            user_id = uuid.uuid4()
            tx.set_user(user_id)
            name = str(claims.get("name") or normalized.split("@")[0])[:120]
            tx.run(
                "INSERT INTO users (id, email, email_normalized, display_name, created_at, updated_at) "
                "VALUES (:id, :e, :n, :name, :now, :now)",
                {"id": user_id, "e": email, "n": normalized, "name": name, "now": now},
            )
        tx.run(
            "INSERT INTO user_identities (id, user_id, provider, subject, email, created_at) "
            "VALUES (:id, :u, :p, :s, :e, :now)",
            {
                "id": uuid.uuid4(),
                "u": user_id,
                "p": provider,
                "s": subject,
                "e": normalized,
                "now": now,
            },
        )
        return user_id
