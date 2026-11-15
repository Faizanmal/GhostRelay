"""Audit history is append-only, hash-chained, signed, and tamper-evident."""

from __future__ import annotations

from typing import Any

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.exc import DBAPIError

from tests.identity.conftest import create_workspace, enroll, invite_and_join, signup


def test_chain_verifies_after_many_operations(app_factory: Any) -> None:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    enroll(owner, ws)
    invite_and_join(owner, ws, app_factory, role="viewer")
    owner.call("PATCH", f"/v1/workspaces/{ws}", {"name": "Renamed"})
    report = owner.client.get(f"/v1/workspaces/{ws}/audit/verify").json()
    assert report["ok"] is True, report
    assert report["events"] >= 5
    actions = [e["action"] for e in owner.client.get(f"/v1/workspaces/{ws}/audit").json()]
    assert {
        "workspace.created",
        "device.enrolled",
        "invitation.created",
        "invitation.accepted",
        "workspace.updated",
    } <= set(actions)


def test_app_role_cannot_update_or_delete_audit_rows(app_factory: Any, engine: Engine) -> None:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    for statement in ("UPDATE audit_events SET action = 'x'", "DELETE FROM audit_events"):
        with pytest.raises(DBAPIError), engine.begin() as conn:
            conn.execute(text("SET LOCAL ROLE ghostrelay_app"))
            conn.execute(text("SELECT set_config('app.workspace_id', :w, true)"), {"w": ws})
            conn.execute(text(statement))


def test_even_superuser_updates_are_blocked_by_trigger(app_factory: Any, engine: Engine) -> None:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    with pytest.raises(DBAPIError), engine.begin() as conn:
        conn.execute(
            text("UPDATE audit_events SET action = 'x' WHERE workspace_id = :w"), {"w": ws}
        )


def test_tampering_is_detected_by_verification(app_factory: Any, engine: Engine) -> None:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    owner.call("PATCH", f"/v1/workspaces/{ws}", {"name": "Second"})
    with engine.begin() as conn:  # an attacker with superuser access and the trigger disabled
        conn.execute(text("ALTER TABLE audit_events DISABLE TRIGGER audit_events_no_update"))
        conn.execute(
            text(
                'UPDATE audit_events SET details = \'{"name": "Evil"}\' WHERE workspace_id = :w AND seq = 2'
            ),
            {"w": ws},
        )
        conn.execute(text("ALTER TABLE audit_events ENABLE TRIGGER audit_events_no_update"))
    report = owner.client.get(f"/v1/workspaces/{ws}/audit/verify").json()
    assert report["ok"] is False
    assert any("seq 2" in p and "hash mismatch" in p for p in report["problems"])


def test_recomputed_hash_without_key_breaks_signature_and_link(
    app_factory: Any, engine: Engine
) -> None:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    owner.call("PATCH", f"/v1/workspaces/{ws}", {"name": "Second"})
    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE audit_events DISABLE TRIGGER audit_events_no_update"))
        conn.execute(
            text("UPDATE audit_events SET hash = sha256(hash) WHERE workspace_id = :w AND seq = 1"),
            {"w": ws},
        )
        conn.execute(text("ALTER TABLE audit_events ENABLE TRIGGER audit_events_no_update"))
    problems = owner.client.get(f"/v1/workspaces/{ws}/audit/verify").json()["problems"]
    assert any("seq 1" in p for p in problems)
    assert any("seq 2" in p and "prev_hash" in p for p in problems)


def test_audit_requires_permission_and_membership(app_factory: Any) -> None:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    auditor = invite_and_join(owner, ws, app_factory, role="auditor")
    viewer = invite_and_join(owner, ws, app_factory, role="viewer")
    assert auditor.client.get(f"/v1/workspaces/{ws}/audit/verify").json()["ok"] is True
    assert viewer.client.get(f"/v1/workspaces/{ws}/audit").status_code == 403
    assert signup(app_factory).client.get(f"/v1/workspaces/{ws}/audit").status_code == 404
