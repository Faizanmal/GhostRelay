"""OIDC Authorization Code + PKCE against an in-memory identity provider (httpx.MockTransport)."""

from __future__ import annotations

import base64
import hashlib
import json
import time
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

from tests.identity.conftest import make_settings, signup, unique

ISSUER = "https://idp.example.test"
CLIENT_ID = "ghostrelay-web"


class FakeIdP:
    def __init__(self) -> None:
        self.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        self.claims: dict[str, Any] = {}
        self.pending: dict[str, Any] = {}  # code -> (nonce, challenge)
        self.overrides: dict[str, Any] = {}

    def handler(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/.well-known/openid-configuration":
            return httpx.Response(
                200,
                json={
                    "issuer": ISSUER,
                    "authorization_endpoint": f"{ISSUER}/authorize",
                    "token_endpoint": f"{ISSUER}/token",
                    "jwks_uri": f"{ISSUER}/jwks",
                },
            )
        if request.url.path == "/jwks":
            jwk = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(self.key.public_key()))
            return httpx.Response(
                200, json={"keys": [{**jwk, "kid": "k1", "alg": "RS256", "use": "sig"}]}
            )
        if request.url.path == "/token":
            form = parse_qs(request.content.decode())
            code = form["code"][0]
            nonce, challenge = self.pending[code]
            verifier = form["code_verifier"][0]
            expected = (
                base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest())
                .rstrip(b"=")
                .decode()
            )
            if expected != challenge:
                return httpx.Response(400, json={"error": "invalid_grant"})
            now = int(time.time())
            claims = {
                "iss": ISSUER,
                "aud": CLIENT_ID,
                "sub": self.claims["sub"],
                "iat": now,
                "exp": now + 300,
                "nonce": nonce,
                **{k: v for k, v in self.claims.items() if k != "sub"},
                **self.overrides,
            }
            token = jwt.encode(claims, self.key, algorithm="RS256", headers={"kid": "k1"})
            return httpx.Response(200, json={"id_token": token, "token_type": "Bearer"})
        return httpx.Response(404)


@pytest.fixture
def idp() -> FakeIdP:
    return FakeIdP()


@pytest.fixture
def oidc_client(app_factory: Any, idp: FakeIdP) -> Any:
    settings = make_settings(
        oidc_issuer=ISSUER,
        oidc_client_id=CLIENT_ID,
        oidc_redirect_uri="http://testserver/v1/auth/oidc/callback",
    )
    return app_factory(settings, oidc_http=httpx.Client(transport=httpx.MockTransport(idp.handler)))


def _authorize(client: Any, idp: FakeIdP, next_path: str = "/workspaces") -> tuple[str, str]:
    response = client.get("/v1/auth/oidc/login", params={"next": next_path}, follow_redirects=False)
    assert response.status_code == 302
    query = parse_qs(urlparse(response.headers["location"]).query)
    assert query["code_challenge_method"] == ["S256"]
    code = unique("code")
    idp.pending[code] = (query["nonce"][0], query["code_challenge"][0])
    return code, query["state"][0]


def test_oidc_login_creates_account_and_session(oidc_client: Any, idp: FakeIdP) -> None:
    email = f"{unique()}@corp.example"
    idp.claims = {"sub": unique("sub"), "email": email, "email_verified": True, "name": "Olive"}
    code, state = _authorize(oidc_client, idp, "/w/acme")
    callback = oidc_client.get(
        "/v1/auth/oidc/callback", params={"code": code, "state": state}, follow_redirects=False
    )
    assert callback.status_code == 302
    assert callback.headers["location"] == "/w/acme"
    me = oidc_client.get("/v1/auth/me").json()
    assert me["user"]["email"] == email
    assert me["user"]["has_password"] is False


def test_state_is_single_use(oidc_client: Any, idp: FakeIdP) -> None:
    idp.claims = {"sub": unique("sub"), "email": f"{unique()}@corp.example", "email_verified": True}
    code, state = _authorize(oidc_client, idp)
    assert (
        oidc_client.get(
            "/v1/auth/oidc/callback", params={"code": code, "state": state}, follow_redirects=False
        ).status_code
        == 302
    )
    replay = oidc_client.get(
        "/v1/auth/oidc/callback", params={"code": code, "state": state}, follow_redirects=False
    )
    assert replay.status_code == 401


@pytest.mark.parametrize(
    "override",
    [{"aud": "someone-else"}, {"nonce": "wrong"}, {"exp": 1}, {"iss": "https://evil.example"}],
)
def test_invalid_id_tokens_are_rejected(
    oidc_client: Any, idp: FakeIdP, override: dict[str, Any]
) -> None:
    idp.claims = {"sub": unique("sub"), "email": f"{unique()}@corp.example", "email_verified": True}
    idp.overrides = override
    code, state = _authorize(oidc_client, idp)
    response = oidc_client.get(
        "/v1/auth/oidc/callback", params={"code": code, "state": state}, follow_redirects=False
    )
    assert response.status_code == 401


def test_open_redirects_are_neutralized(oidc_client: Any, idp: FakeIdP) -> None:
    idp.claims = {"sub": unique("sub"), "email": f"{unique()}@corp.example", "email_verified": True}
    code, state = _authorize(oidc_client, idp, "//evil.example/steal")
    response = oidc_client.get(
        "/v1/auth/oidc/callback", params={"code": code, "state": state}, follow_redirects=False
    )
    assert response.headers["location"] == "/workspaces"


def test_existing_account_links_only_with_verified_email(
    app_factory: Any, oidc_client: Any, idp: FakeIdP
) -> None:
    existing = signup(app_factory)
    idp.claims = {"sub": unique("sub"), "email": existing.email, "email_verified": False}
    code, state = _authorize(oidc_client, idp)
    assert (
        oidc_client.get(
            "/v1/auth/oidc/callback", params={"code": code, "state": state}, follow_redirects=False
        ).status_code
        == 401
    )
    idp.claims["email_verified"] = True
    code, state = _authorize(oidc_client, idp)
    assert (
        oidc_client.get(
            "/v1/auth/oidc/callback", params={"code": code, "state": state}, follow_redirects=False
        ).status_code
        == 302
    )
    assert oidc_client.get("/v1/auth/me").json()["user"]["id"] == existing.user_id


def test_oidc_disabled_returns_503(client: Any) -> None:
    assert client.get("/v1/auth/oidc/login", follow_redirects=False).status_code == 503
    assert client.get("/v1/auth/config").json()["oidc_enabled"] is False
