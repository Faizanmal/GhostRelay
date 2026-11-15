"""Cross-tenant access at the API and database boundaries."""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.exc import DBAPIError

from tests.identity.conftest import create_workspace, enroll, signup


@pytest.fixture
def two_tenants(app_factory: Any) -> dict[str, Any]:
    alice = signup(app_factory, name="Alice")
    bob = signup(app_factory, name="Bob")
    ws_a = create_workspace(alice)
    ws_b = create_workspace(bob)
    device_a = enroll(alice, ws_a)
    invite = alice.call(
        "POST",
        f"/v1/workspaces/{ws_a}/invitations",
        {"email": "carol@example.org", "role": "viewer"},
    )
    return {
        "alice": alice,
        "bob": bob,
        "ws_a": ws_a,
        "ws_b": ws_b,
        "device_a": device_a,
        "invitation_a": invite.json()["invitation_id"],
    }


@pytest.mark.parametrize(
    "path",
    [
        "",
        "/members",
        "/devices",
        "/audit",
        "/invitations",
        "/grants",
        "/roles",
        "/resources",
        "/keys",
        "/onboarding",
        "/revocations",
        "/audit/verify",
    ],
)
def test_foreign_workspace_reads_return_404(two_tenants: dict[str, Any], path: str) -> None:
    bob, ws_a = two_tenants["bob"], two_tenants["ws_a"]
    response = bob.client.get(f"/v1/workspaces/{ws_a}{path}")
    assert response.status_code == 404, response.text


def test_foreign_workspace_writes_return_404(two_tenants: dict[str, Any]) -> None:
    bob, ws_a, dev = two_tenants["bob"], two_tenants["ws_a"], two_tenants["device_a"]
    assert (
        bob.call(
            "POST", f"/v1/workspaces/{ws_a}/invitations", {"email": "x@ex.org", "role": "viewer"}
        ).status_code
        == 404
    )
    assert (
        bob.call(
            "POST", f"/v1/workspaces/{ws_a}/devices/{dev.device_id}/actions", {"action": "revoke"}
        ).status_code
        == 404
    )
    assert bob.call("PATCH", f"/v1/workspaces/{ws_a}", {"name": "pwned"}).status_code == 404


def test_foreign_object_ids_inside_own_workspace_are_invisible(two_tenants: dict[str, Any]) -> None:
    """Bob uses his own workspace path with Alice's object ids: RLS makes them not exist."""
    bob, ws_b, dev = two_tenants["bob"], two_tenants["ws_b"], two_tenants["device_a"]
    assert (
        bob.call(
            "POST", f"/v1/workspaces/{ws_b}/devices/{dev.device_id}/actions", {"action": "revoke"}
        ).status_code
        == 404
    )
    assert (
        bob.call(
            "DELETE", f"/v1/workspaces/{ws_b}/invitations/{two_tenants['invitation_a']}"
        ).status_code
        == 404
    )
    devices = bob.client.get(f"/v1/workspaces/{ws_b}/devices").json()
    assert all(d["id"] != dev.device_id for d in devices)


def test_workspace_listing_only_shows_memberships(two_tenants: dict[str, Any]) -> None:
    listed = {w["id"] for w in two_tenants["bob"].client.get("/v1/workspaces").json()}
    assert listed == {two_tenants["ws_b"]}


def _as_app(conn: Any, workspace_id: str | None = None, user_id: str | None = None) -> None:
    conn.execute(text("SET LOCAL ROLE ghostrelay_app"))
    conn.execute(
        text(
            "SELECT set_config('app.workspace_id', :w, true), set_config('app.user_id', :u, true)"
        ),
        {"w": workspace_id or "", "u": user_id or ""},
    )


def test_rls_hides_other_tenants_rows(two_tenants: dict[str, Any], engine: Engine) -> None:
    ws_a, ws_b = two_tenants["ws_a"], two_tenants["ws_b"]
    with engine.begin() as conn:
        _as_app(conn, ws_b)
        assert (
            conn.execute(
                text("SELECT count(*) FROM devices WHERE workspace_id = :a"), {"a": ws_a}
            ).scalar()
            == 0
        )
        assert (
            conn.execute(
                text("SELECT count(*) FROM workspace_keys WHERE workspace_id = :a"), {"a": ws_a}
            ).scalar()
            == 0
        )
        assert (
            conn.execute(
                text("SELECT count(*) FROM audit_events WHERE workspace_id = :a"), {"a": ws_a}
            ).scalar()
            == 0
        )
        visible = {
            str(r[0]) for r in conn.execute(text("SELECT DISTINCT workspace_id FROM memberships"))
        }
        assert visible <= {ws_b}


def test_rls_without_context_sees_nothing(two_tenants: dict[str, Any], engine: Engine) -> None:
    with engine.begin() as conn:
        _as_app(conn)
        for table in (
            "users",
            "sessions",
            "workspaces",
            "memberships",
            "devices",
            "invitations",
            "audit_events",
        ):
            assert conn.execute(text(f"SELECT count(*) FROM {table}")).scalar() == 0, table


def test_rls_blocks_cross_tenant_inserts(two_tenants: dict[str, Any], engine: Engine) -> None:
    ws_a, ws_b = two_tenants["ws_a"], two_tenants["ws_b"]
    with pytest.raises(DBAPIError), engine.begin() as conn:
        _as_app(conn, ws_b)
        conn.execute(
            text(
                "INSERT INTO resources (id, workspace_id, type, name) VALUES (:id, :a, 'site', 'x')"
            ),
            {"id": uuid.uuid4(), "a": ws_a},
        )


def test_composite_foreign_keys_block_cross_tenant_references(
    two_tenants: dict[str, Any], engine: Engine
) -> None:
    """Even as superuser (no RLS), a binding cannot reference another workspace's membership."""
    ws_a, ws_b = two_tenants["ws_a"], two_tenants["ws_b"]
    with engine.begin() as conn:
        membership_a = conn.execute(
            text("SELECT id FROM memberships WHERE workspace_id = :a"), {"a": ws_a}
        ).scalar()
        role_b = conn.execute(
            text("SELECT id FROM roles WHERE workspace_id = :b AND key = 'owner'"), {"b": ws_b}
        ).scalar()
    with pytest.raises(DBAPIError), engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO role_bindings (id, workspace_id, membership_id, role_id) VALUES (:id, :b, :m, :r)"
            ),
            {"id": uuid.uuid4(), "b": ws_b, "m": membership_a, "r": role_b},
        )


def test_app_role_cannot_bypass_rls_or_alter_tables(engine: Engine) -> None:
    with engine.begin() as conn:
        row = conn.execute(
            text("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'ghostrelay_app'")
        ).one()
    assert row == (False, False)
    with pytest.raises(DBAPIError), engine.begin() as conn:
        _as_app(conn)
        conn.execute(text("ALTER TABLE devices DISABLE ROW LEVEL SECURITY"))
