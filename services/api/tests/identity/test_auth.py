from __future__ import annotations

from typing import Any

from sqlalchemy import Engine, text

from tests.identity.conftest import PASSWORD, FakeClock, signup, unique


def test_signup_sets_http_only_session_and_me_works(app_factory: Any) -> None:
    user = signup(app_factory, name="Ada")
    cookie = user.client.cookies.get("gr_session")
    assert cookie
    me = user.client.get("/v1/auth/me")
    assert me.status_code == 200
    body = me.json()
    assert body["user"]["email"] == user.email
    assert body["csrf_token"] == user.csrf
    assert body["workspaces"] == []


def test_signup_rejects_duplicates_weak_passwords_and_bad_email(app_factory: Any) -> None:
    user = signup(app_factory)
    client = app_factory()
    dup = client.post(
        "/v1/auth/signup",
        json={"email": user.email.upper(), "password": PASSWORD, "display_name": "X"},
    )
    assert dup.status_code == 409
    weak = client.post(
        "/v1/auth/signup",
        json={"email": f"{unique()}@ex.org", "password": "short", "display_name": "X"},
    )
    assert weak.status_code == 422
    bad = client.post(
        "/v1/auth/signup", json={"email": "nope", "password": PASSWORD, "display_name": "X"}
    )
    assert bad.status_code == 422
    extra = client.post(
        "/v1/auth/signup",
        json={
            "email": f"{unique()}@ex.org",
            "password": PASSWORD,
            "display_name": "X",
            "is_admin": True,
        },
    )
    assert extra.status_code == 422


def test_session_token_is_stored_only_as_hash(app_factory: Any, engine: Engine) -> None:
    user = signup(app_factory)
    token = user.client.cookies.get("gr_session")
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT token_hash::text, ip, user_agent FROM sessions")).all()
    assert all(token not in str(row) for row in rows)


def test_login_failures_are_generic_and_lock_the_account(
    app_factory: Any, clock: FakeClock
) -> None:
    user = signup(app_factory)
    client = app_factory()
    unknown = client.post(
        "/v1/auth/login", json={"email": f"{unique()}@ex.org", "password": PASSWORD}
    )
    wrong = client.post(
        "/v1/auth/login", json={"email": user.email, "password": "wrong password value"}
    )
    assert unknown.status_code == wrong.status_code == 401
    assert unknown.json()["detail"] == wrong.json()["detail"]
    for _ in range(4):
        client.post(
            "/v1/auth/login", json={"email": user.email, "password": "wrong password value"}
        )
    locked = client.post("/v1/auth/login", json={"email": user.email, "password": PASSWORD})
    assert locked.status_code == 401, "correct password must not work while locked"
    clock.advance(minutes=16)
    assert (
        client.post("/v1/auth/login", json={"email": user.email, "password": PASSWORD}).status_code
        == 200
    )


def test_idle_expired_session_is_rejected(app_factory: Any, clock: FakeClock) -> None:
    user = signup(app_factory)
    clock.advance(minutes=721)
    response = user.client.get("/v1/auth/me")
    assert response.status_code == 401
    assert "expired" in response.json()["detail"]


def test_activity_slides_idle_expiry_but_absolute_expiry_holds(
    app_factory: Any, clock: FakeClock
) -> None:
    user = signup(app_factory)
    for _ in range(16):  # 16 x 10h = 160h of continuous activity
        clock.advance(hours=10)
        assert user.client.get("/v1/auth/me").status_code == 200
    clock.advance(hours=9)  # 169h total > 168h absolute limit
    assert user.client.get("/v1/auth/me").status_code == 401


def test_logout_and_revoked_sessions_stop_working(app_factory: Any) -> None:
    user = signup(app_factory)
    stolen = user.client.cookies.get("gr_session")
    assert user.call("POST", "/v1/auth/logout").status_code == 204
    replay = app_factory()
    replay.cookies.set("gr_session", stolen)
    assert replay.get("/v1/auth/me").status_code == 401


def test_csrf_header_required_for_unsafe_methods(app_factory: Any) -> None:
    user = signup(app_factory)
    missing = user.call("POST", "/v1/workspaces", {"name": "X", "slug": unique("ws-")}, csrf=False)
    assert missing.status_code == 403
    forged = user.client.post(
        "/v1/workspaces", json={"name": "X", "slug": unique("ws-")}, headers={"x-gr-csrf": "forged"}
    )
    assert forged.status_code == 403
    assert user.client.get("/v1/workspaces").status_code == 200  # safe methods need no CSRF header


def test_session_listing_and_revoking_other_sessions(app_factory: Any) -> None:
    user = signup(app_factory)
    other = app_factory()
    login = other.post("/v1/auth/login", json={"email": user.email, "password": PASSWORD})
    assert login.status_code == 200
    sessions = user.client.get("/v1/auth/sessions").json()
    assert len([s for s in sessions if s["active"]]) == 2
    assert sum(1 for s in sessions if s["current"]) == 1
    assert user.call("POST", "/v1/auth/sessions/revoke-others").json() == {"revoked": 1}
    assert other.get("/v1/auth/me").status_code == 401
    assert user.client.get("/v1/auth/me").status_code == 200


def test_cannot_revoke_someone_elses_session(app_factory: Any) -> None:
    alice = signup(app_factory)
    bob = signup(app_factory)
    bob_session = bob.client.get("/v1/auth/me").json()["session_id"]
    assert alice.call("DELETE", f"/v1/auth/sessions/{bob_session}").status_code == 404
    assert bob.client.get("/v1/auth/me").status_code == 200


def test_failed_logins_across_many_accounts_are_rate_limited_per_client(
    app_factory: Any, clock: FakeClock
) -> None:
    from tests.identity.conftest import make_settings

    settings = make_settings(auth_rate_failed_logins_per_ip=5, auth_rate_window_seconds=60)
    client = app_factory(settings)
    victim = signup(app_factory)
    codes = [
        client.post(
            "/v1/auth/login", json={"email": f"{unique()}@example.org", "password": "wrong"}
        ).status_code
        for _ in range(5)
    ]
    assert codes == [401] * 5
    # Window full: even the correct password of a real account is refused without being checked.
    blocked = client.post("/v1/auth/login", json={"email": victim.email, "password": PASSWORD})
    assert blocked.status_code == 429
    assert int(blocked.headers["retry-after"]) > 0
    assert blocked.json()["code"] == "PolicyDenied"
    clock.advance(seconds=61)
    ok = client.post("/v1/auth/login", json={"email": victim.email, "password": PASSWORD})
    assert ok.status_code == 200, ok.text


def test_successful_logins_do_not_consume_the_failure_budget(app_factory: Any) -> None:
    from tests.identity.conftest import make_settings

    settings = make_settings(auth_rate_failed_logins_per_ip=5)
    client = app_factory(settings)
    user = signup(app_factory)
    for _ in range(8):
        r = client.post("/v1/auth/login", json={"email": user.email, "password": PASSWORD})
        assert r.status_code == 200, r.text


def test_signups_are_rate_limited_per_client(app_factory: Any, clock: FakeClock) -> None:
    from tests.identity.conftest import make_settings

    client = app_factory(make_settings(auth_rate_signups_per_ip=3, auth_rate_window_seconds=60))
    body = {"password": PASSWORD, "display_name": "x"}
    codes = [
        client.post("/v1/auth/signup", json=body | {"email": f"{unique()}@example.org"}).status_code
        for _ in range(4)
    ]
    assert codes == [201, 201, 201, 429]
    clock.advance(seconds=61)
    again = client.post("/v1/auth/signup", json=body | {"email": f"{unique()}@example.org"})
    assert again.status_code == 201


def test_api_responses_carry_nosniff(client: Any) -> None:
    assert client.get("/health").headers["x-content-type-options"] == "nosniff"
