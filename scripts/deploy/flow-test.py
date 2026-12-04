"""End-to-end check of a deployed stack through its public URL (HTTPS, Caddy, web proxy, API, PostgreSQL).

    uv run --project services/api python scripts/deploy/flow-test.py https://ghostrelay.example.com
    INSECURE=1 uv run --project services/api python scripts/deploy/flow-test.py https://localhost:8443

Needs signup enabled (GR_SIGNUP_ENABLED=true). Creates one throwaway account and workspace. Prints PASS/FAIL lines.
"""

from __future__ import annotations

import os
import random
import sys
import time

import httpx

base = (sys.argv[1] if len(sys.argv) > 1 else "").rstrip("/")
if not base:
    sys.exit("usage: flow-test.py <https://host[:port]>")
verify = os.environ.get("INSECURE") != "1"
failed = False


def check(name: str, ok: bool, detail: object = "") -> None:
    global failed
    print(("PASS  " if ok else "FAIL  ") + name + ("" if ok else f"  ({str(detail)[:200]})"))
    failed = failed or not ok


tag = random.randrange(10**9)
email, password = f"flow-{tag}@example.test", "Correct-Horse-9-Battery!"
with httpx.Client(
    base_url=base + "/hub/v1", verify=verify, timeout=60, follow_redirects=False
) as c:
    cfg = c.get("/auth/config")
    check("auth config reachable", cfg.status_code == 200, cfg.text)
    if not cfg.json().get("signup_enabled"):
        sys.exit(
            "signup is disabled: set GR_SIGNUP_ENABLED=true for this test, then set it back to false"
        )

    r = c.post(
        "/auth/signup", json={"email": email, "password": password, "display_name": "Flow Test"}
    )
    check("signup", r.status_code == 201, r.text)
    csrf = {"x-gr-csrf": r.json().get("csrf_token", "")}
    cookie = r.headers.get("set-cookie", "")
    check(
        "session cookie is __Host-, Secure, HttpOnly, SameSite=Lax",
        all(part in cookie for part in ("__Host-gr_session=", "Secure", "HttpOnly", "SameSite=lax"))
        or all(
            part in cookie.lower()
            for part in ("__host-gr_session=", "secure", "httponly", "samesite=lax")
        ),
        cookie[:120],
    )
    check(
        "cookie has no Domain attribute (host-only)", "domain=" not in cookie.lower(), cookie[:120]
    )

    me = c.get("/auth/me")
    check(
        "session works (/auth/me)",
        me.status_code == 200 and me.json()["user"]["email"] == email,
        me.text,
    )

    ws = c.post("/workspaces", json={"name": "Flow WS", "slug": f"flow-{tag}"}, headers=csrf)
    check("create workspace", ws.status_code == 201, ws.text)
    wid = ws.json().get("id", "")

    no_csrf = c.post("/workspaces", json={"name": "x", "slug": f"nc-{tag}"})
    check("write without CSRF token is refused", no_csrf.status_code == 403, no_csrf.status_code)

    doc = c.post(
        f"/workspaces/{wid}/knowledge/documents",
        headers=csrf,
        json={
            "title": "Pump guide",
            "filename": "pump.txt",
            "doc_type": "sop",
            "content_text": "To restart pump P-17 close valve V-3 first. The seal is replaced every 4000 hours.",
        },
    )
    check("upload a document", doc.status_code in (200, 201, 202), doc.text)
    # Indexing is asynchronous (background task), so ask until the document is searchable (up to ~40 s).
    ask = None
    for _ in range(20):
        c.post(f"/workspaces/{wid}/knowledge/process", headers=csrf)
        ask = c.post(
            f"/workspaces/{wid}/knowledge/ask",
            headers=csrf,
            json={"question": "How do I restart pump P-17?"},
        )
        if ask.status_code == 200 and ask.json().get("status") == "answered":
            break
        time.sleep(2)
    check(
        "cited answer from the uploaded document",
        ask is not None and ask.status_code == 200 and "V-3" in ask.text,
        ask.text if ask else "",
    )

    audit = c.get(f"/workspaces/{wid}/audit/verify")
    check(
        "audit chain verifies",
        audit.status_code == 200 and audit.json().get("ok") is True,
        audit.text,
    )

    out = c.post("/auth/logout", headers=csrf)
    check("logout", out.status_code == 204, out.status_code)
    check("session is dead after logout", c.get("/auth/me").status_code == 401)

    bad = c.post("/auth/login", json={"email": email, "password": "wrong"})
    check("wrong password gets the generic 401", bad.status_code == 401, bad.status_code)
    good = c.post("/auth/login", json={"email": email, "password": password})
    check("login with the right password", good.status_code == 200, good.text)

print("RESULT:", "FAIL" if failed else "PASS")
sys.exit(1 if failed else 0)
