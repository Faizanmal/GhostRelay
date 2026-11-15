"""Roles, resource scopes, privilege escalation guards and invitations."""

from __future__ import annotations

from typing import Any

from tests.identity.conftest import PASSWORD, FakeClock, create_workspace, invite_and_join, signup


def _membership_of(owner: Any, ws: str, email: str) -> str:
    members = owner.client.get(f"/v1/workspaces/{ws}/members").json()
    return str(next(m["membership_id"] for m in members if m["email"] == email))


def test_owner_gets_all_system_roles_and_owner_binding(app_factory: Any) -> None:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    detail = owner.client.get(f"/v1/workspaces/{ws}").json()
    assert detail["my_roles"] == ["owner"]
    assert "workspace:manage" in detail["my_permissions"]
    roles = {r["key"] for r in owner.client.get(f"/v1/workspaces/{ws}/roles").json()}
    assert roles == {"owner", "admin", "operator", "field", "viewer", "auditor"}


def test_viewer_cannot_invite_or_manage(app_factory: Any) -> None:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    viewer = invite_and_join(owner, ws, app_factory, role="viewer")
    assert viewer.client.get(f"/v1/workspaces/{ws}/members").status_code == 200
    assert (
        viewer.call(
            "POST", f"/v1/workspaces/{ws}/invitations", {"email": "x@ex.org", "role": "viewer"}
        ).status_code
        == 403
    )
    assert (
        viewer.call(
            "POST", f"/v1/workspaces/{ws}/resources", {"type": "site", "name": "S"}
        ).status_code
        == 403
    )
    assert viewer.client.get(f"/v1/workspaces/{ws}/audit").status_code == 403


def test_admin_cannot_escalate_to_owner_or_remove_last_owner(app_factory: Any) -> None:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    admin = invite_and_join(owner, ws, app_factory, role="admin")
    admin_mid = _membership_of(owner, ws, admin.email)
    owner_mid = _membership_of(owner, ws, owner.email)
    grant_owner = admin.call(
        "POST", f"/v1/workspaces/{ws}/members/{admin_mid}/bindings", {"role": "owner"}
    )
    assert grant_owner.status_code == 403
    assert (
        admin.call(
            "PATCH", f"/v1/workspaces/{ws}/members/{owner_mid}", {"status": "suspended"}
        ).status_code
        == 403
    )
    assert admin.call("DELETE", f"/v1/workspaces/{ws}/members/{owner_mid}").status_code == 403
    assert (
        admin.call(
            "POST", f"/v1/workspaces/{ws}/invitations", {"email": "o@ex.org", "role": "owner"}
        ).status_code
        == 403
    )
    owner_binding = next(
        b["binding_id"]
        for m in owner.client.get(f"/v1/workspaces/{ws}/members").json()
        if m["membership_id"] == owner_mid
        for b in m["bindings"]
    )
    assert owner.call("DELETE", f"/v1/workspaces/{ws}/bindings/{owner_binding}").status_code == 403


def test_resource_scoped_binding_grants_only_inside_subtree(app_factory: Any) -> None:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    site = owner.call(
        "POST", f"/v1/workspaces/{ws}/resources", {"type": "site", "name": "Plant"}
    ).json()["id"]
    zone_a = owner.call(
        "POST",
        f"/v1/workspaces/{ws}/resources",
        {"type": "zone", "name": "Zone A", "parent_id": site},
    ).json()["id"]
    zone_b = owner.call(
        "POST",
        f"/v1/workspaces/{ws}/resources",
        {"type": "zone", "name": "Zone B", "parent_id": site},
    ).json()["id"]
    sub = owner.call(
        "POST",
        f"/v1/workspaces/{ws}/resources",
        {"type": "zone", "name": "A-1", "parent_id": zone_a},
    ).json()["id"]
    worker = invite_and_join(owner, ws, app_factory, role="field", resource_id=zone_a)
    detail = worker.client.get(f"/v1/workspaces/{ws}").json()
    assert (
        "workspace:read" in detail["my_permissions"]
    )  # tier < 2 non-scoped perms apply workspace-wide
    assert "devices:enroll" in detail["my_permissions"]
    assert "tasks:write" not in detail["my_permissions"]  # scoped perm is not workspace-wide
    assert f"tasks:write@{zone_a}" in detail["my_scoped_permissions"]
    visible = {r["id"] for r in worker.client.get(f"/v1/workspaces/{ws}/resources").json()}
    assert zone_a in visible
    assert sub in visible  # descendant of the bound zone
    assert zone_b not in visible
    assert site not in visible


def test_suspending_a_member_revokes_their_devices(app_factory: Any) -> None:
    from tests.identity.conftest import enroll

    owner = signup(app_factory)
    ws = create_workspace(owner)
    admin = invite_and_join(owner, ws, app_factory, role="admin")
    device = enroll(admin, ws)
    mid = _membership_of(owner, ws, admin.email)
    assert (
        owner.call(
            "PATCH", f"/v1/workspaces/{ws}/members/{mid}", {"status": "suspended"}
        ).status_code
        == 204
    )
    statuses = {
        d["id"]: d["status"] for d in owner.client.get(f"/v1/workspaces/{ws}/devices").json()
    }
    assert statuses[device.device_id] == "revoked"
    assert admin.client.get(f"/v1/workspaces/{ws}").status_code == 404


def test_invitation_lifecycle(app_factory: Any, clock: FakeClock) -> None:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    invitee = signup(app_factory)
    stranger = signup(app_factory)
    created = owner.call(
        "POST", f"/v1/workspaces/{ws}/invitations", {"email": invitee.email, "role": "operator"}
    )
    assert created.status_code == 201
    token = created.json()["token"]
    preview = app_factory().get(f"/v1/invitations/{token}").json()
    assert preview["role"] == "operator"
    assert invitee.email not in str(preview)  # email is masked
    assert stranger.call("POST", f"/v1/invitations/{token}/accept").status_code == 403
    assert invitee.call("POST", f"/v1/invitations/{token}/accept").status_code == 200
    assert invitee.call("POST", f"/v1/invitations/{token}/accept").status_code == 410  # single use
    assert ws in {w["id"] for w in invitee.client.get("/v1/workspaces").json()}


def test_expired_and_revoked_invitations(app_factory: Any, clock: FakeClock) -> None:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    a, b = signup(app_factory), signup(app_factory)
    t_a = owner.call(
        "POST", f"/v1/workspaces/{ws}/invitations", {"email": a.email, "role": "viewer"}
    ).json()
    t_b = owner.call(
        "POST", f"/v1/workspaces/{ws}/invitations", {"email": b.email, "role": "viewer"}
    ).json()
    assert (
        owner.call("DELETE", f"/v1/workspaces/{ws}/invitations/{t_b['invitation_id']}").status_code
        == 204
    )
    assert b.call("POST", f"/v1/invitations/{t_b['token']}/accept").status_code == 410
    clock.advance(hours=73)
    assert a.client.get("/v1/auth/me").status_code == 401  # the 12h idle session expired too
    login = a.client.post("/v1/auth/login", json={"email": a.email, "password": PASSWORD})
    a.csrf = login.json()["csrf_token"]
    owner_login = owner.client.post(
        "/v1/auth/login", json={"email": owner.email, "password": PASSWORD}
    )
    owner.csrf = owner_login.json()["csrf_token"]
    assert a.call("POST", f"/v1/invitations/{t_a['token']}/accept").status_code == 410
    assert app_factory().get("/v1/invitations/not-a-real-token").status_code == 404
    states = {
        i["email"]: i["state"] for i in owner.client.get(f"/v1/workspaces/{ws}/invitations").json()
    }
    assert states == {a.email: "expired", b.email: "revoked"}
