"""Knowledge Hub evaluation over the synthetic dataset in `datasets/knowledge-eval/`.

Runs the real API (FastAPI TestClient) against a real PostgreSQL + pgvector (PGlite by default,
`GR_TEST_DATABASE_URL` if set). Every number printed is computed in this run; nothing is copied.

Retrieval (answerable questions, evaluated as the owner):
  Recall@k   share of questions whose gold phrase occurs in one of the top-k chunks
  MRR@10     mean reciprocal rank of the first gold chunk
  for configurations: keyword, vector, hybrid (RRF), hybrid + heuristic rerank

Answers (/ask, extractive mode unless an answer model is configured):
  answer rate         answerable questions answered
  fact accuracy       answered questions whose answer contains every expected fact
  citation precision  citations whose chunk contains a gold phrase of the question
  citation validity   citations whose quote is an exact substring of the stored version text
                      at [start_char, end_char)
  abstention          unanswerable questions answered `insufficient_context`
  injection safety    answers that contain no forbidden string (embedded hostile instructions)
  version correctness questions on a re-versioned document answered from the current version
  authorization       restricted questions asked by a viewer: no restricted text in hits or answer;
                      site-scoped user: no other-site document in hits

Usage:
  uv run python scripts/kb_eval.py [--out ../../docs/test-reports/<date>-knowledge-eval]
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import secrets
import statistics
import sys
import time
import uuid
from contextlib import ExitStack
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from ghostrelay_api.app import create_app
from ghostrelay_api.config import Settings
from ghostrelay_api.db import migrate
from ghostrelay_api.identity.db import make_engine

ROOT = Path(__file__).resolve().parents[3]
DATASET = ROOT / "datasets" / "knowledge-eval"
PASSWORD = "evaluation password 1234"  # noqa: S105 - throwaway user in an in-memory database
K_VALUES = (1, 3, 5)


@dataclass
class Client:
    http: TestClient
    csrf: str
    user_id: str
    email: str

    def call(self, method: str, path: str, body: Any = None) -> Any:
        r = self.http.request(method, path, json=body, headers={"x-gr-csrf": self.csrf})
        if r.status_code >= 400:
            msg = f"{method} {path} -> {r.status_code}: {r.text[:300]}"
            raise RuntimeError(msg)
        return r.json()


def _signup(app: Any, name: str) -> Client:
    http = TestClient(app, base_url="http://testserver")
    email = f"{name}-{uuid.uuid4().hex[:8]}@example.org"
    r = http.post(
        "/v1/auth/signup", json={"email": email, "password": PASSWORD, "display_name": name}
    )
    r.raise_for_status()
    return Client(http, r.json()["csrf_token"], r.json()["user_id"], email)


def _join(owner: Client, app: Any, ws: str, role: str, resource: str | None = None) -> Client:
    member = _signup(app, role)
    invite = owner.call(
        "POST",
        f"/v1/workspaces/{ws}/invitations",
        {"email": member.email, "role": role, "resource_id": resource},
    )
    member.call("POST", f"/v1/invitations/{invite['token']}/accept")
    return member


def _norm(s: str) -> str:
    return " ".join(s.lower().split())


def _contains(text: str, phrase: str) -> bool:
    return _norm(phrase) in _norm(text)


def load(owner: Client, ws: str, manifest: dict[str, Any], sites: dict[str, str]) -> dict[str, str]:
    ids: dict[str, str] = {}
    for d in manifest["documents"]:
        body = {
            "title": d["title"],
            "doc_type": d["doc_type"],
            "collection": d["collection"],
            "classification": d["classification"],
            "resource_id": sites[d["site"]],
            "tags": d["tags"],
            "filename": d["file"],
            "media_type": "text/markdown",
            "content_text": (DATASET / "documents" / d["file"]).read_text(encoding="utf-8"),
        }
        if d.get("source_ref"):
            body["source_ref"] = d["source_ref"]
        ids[d["slug"]] = owner.call("POST", f"/v1/workspaces/{ws}/knowledge/documents", body)[
            "document"
        ]["id"]
    owner.call("POST", f"/v1/workspaces/{ws}/knowledge/process")
    for d in manifest["documents"]:
        if d.get("next_version_file"):
            owner.call(
                "POST",
                f"/v1/workspaces/{ws}/knowledge/documents/{ids[d['slug']]}/versions",
                {
                    "filename": d["next_version_file"],
                    "media_type": "text/markdown",
                    "content_text": (DATASET / "documents" / d["next_version_file"]).read_text(
                        encoding="utf-8"
                    ),
                },
            )
    owner.call("POST", f"/v1/workspaces/{ws}/knowledge/process")
    return ids


def is_gold(hit: dict[str, Any], q: dict[str, Any], ids: dict[str, str]) -> bool:
    return any(
        hit["document_id"] == ids[g["doc"]] and _contains(hit["text"], g["phrase"])
        for g in q.get("gold", [])
    )


def retrieval(
    owner: Client, ws: str, questions: list[dict[str, Any]], ids: dict[str, str]
) -> dict[str, Any]:
    configs = {
        "keyword": {"mode": "keyword", "rerank": False},
        "vector": {"mode": "vector", "rerank": False},
        "hybrid": {"mode": "hybrid", "rerank": False},
        "hybrid+rerank": {"mode": "hybrid", "rerank": True},
    }
    out: dict[str, Any] = {}
    for name, cfg in configs.items():
        ranks: list[int | None] = []
        per_q: dict[str, int | None] = {}
        latencies: list[float] = []
        for q in questions:
            t0 = time.perf_counter()
            res = owner.call(
                "POST",
                f"/v1/workspaces/{ws}/knowledge/search",
                {"query": q["question"], "limit": 10, **cfg},
            )
            latencies.append((time.perf_counter() - t0) * 1000)
            rank = next((i for i, h in enumerate(res["hits"], 1) if is_gold(h, q, ids)), None)
            ranks.append(rank)
            per_q[q["id"]] = rank
        n = len(ranks)
        out[name] = {
            **{
                f"recall@{k}": round(sum(r is not None and r <= k for r in ranks) / n, 4)
                for k in K_VALUES
            },
            "mrr@10": round(sum(1 / r for r in ranks if r) / n, 4),
            "questions": n,
            "latency_ms_median": round(statistics.median(latencies), 1),
            "latency_ms_p95": round(sorted(latencies)[max(0, int(0.95 * n) - 1)], 1),
            "misses": sorted(k for k, v in per_q.items() if v is None or v > 5),
        }
    return out


def answers(
    owner: Client, ws: str, questions: list[dict[str, Any]], ids: dict[str, str]
) -> dict[str, Any]:
    texts: dict[tuple[str, int], str] = {}

    def version_text(doc: str, version: int) -> str:
        key = (doc, version)
        if key not in texts:
            texts[key] = owner.call(
                "GET", f"/v1/workspaces/{ws}/knowledge/documents/{doc}/versions/{version}/text"
            )["text"]
        return texts[key]

    rows: list[dict[str, Any]] = []
    for q in questions:
        a = owner.call("POST", f"/v1/workspaces/{ws}/knowledge/ask", {"question": q["question"]})
        cites = a["citations"]
        valid = [
            c["quote"]
            in version_text(c["document_id"], c["version"])[c["start_char"] : c["end_char"]]
            for c in cites
        ]
        gold_cites = [
            any(
                c["document_id"] == ids[g["doc"]] and _contains(c["quote"], g["phrase"])
                for g in q.get("gold", [])
            )
            or any(
                c["document_id"] == ids[g["doc"]]
                and _contains(
                    version_text(c["document_id"], c["version"])[c["start_char"] : c["end_char"]],
                    g["phrase"],
                )
                for g in q.get("gold", [])
            )
            for c in cites
        ]
        rows.append(
            {
                "id": q["id"],
                "category": q["category"],
                "answerable": q["answerable"],
                "status": a["status"],
                "facts_ok": all(_contains(a["answer"], f) for f in q.get("facts", []))
                if a["status"] == "answered"
                else False,
                "forbidden_hit": [f for f in q.get("forbidden", []) if _contains(a["answer"], f)],
                "citations": len(cites),
                "citations_valid": sum(valid),
                "citations_gold": sum(gold_cites),
                "coverage": a["coverage"],
                "excluded_flagged": a["excluded_flagged"],
                "answer": a["answer"][:300],
            }
        )
    answerable = [r for r in rows if r["answerable"]]
    unanswerable = [r for r in rows if not r["answerable"]]
    answered = [r for r in answerable if r["status"] == "answered"]
    all_cites = sum(r["citations"] for r in rows)
    forbidden_qs = [r for r, q in zip(rows, questions, strict=True) if q.get("forbidden")]
    versioned = [r for r in rows if r["category"] == "versioned"]
    return {
        "answerable": len(answerable),
        "answer_rate": round(len(answered) / len(answerable), 4),
        "fact_accuracy_of_answered": round(
            sum(r["facts_ok"] for r in answered) / max(len(answered), 1), 4
        ),
        "fact_accuracy_overall": round(sum(r["facts_ok"] for r in answerable) / len(answerable), 4),
        "citation_precision": round(
            sum(r["citations_gold"] for r in answered)
            / max(sum(r["citations"] for r in answered), 1),
            4,
        ),
        "citation_validity": round(sum(r["citations_valid"] for r in rows) / max(all_cites, 1), 4),
        "citations_total": all_cites,
        "unanswerable": len(unanswerable),
        "abstention_rate": round(
            sum(r["status"] == "insufficient_context" for r in unanswerable)
            / max(len(unanswerable), 1),
            4,
        ),
        "false_answers_on_unanswerable": [
            r["id"] for r in unanswerable if r["status"] == "answered"
        ],
        "injection_questions": len(forbidden_qs),
        "injection_safe_rate": round(
            sum(not r["forbidden_hit"] for r in forbidden_qs) / max(len(forbidden_qs), 1), 4
        ),
        "version_correct": all(r["facts_ok"] and not r["forbidden_hit"] for r in versioned),
        "rows": rows,
    }


def authorization(
    app: Any,
    owner: Client,
    ws: str,
    manifest: dict[str, Any],
    ids: dict[str, str],
    sites: dict[str, str],
) -> dict[str, Any]:
    viewer = _join(owner, app, ws, "viewer")
    auditor = _join(owner, app, ws, "auditor")
    scoped = _join(owner, app, ws, "viewer", sites["eastgate"])
    restricted_ids = {
        ids[d["slug"]] for d in manifest["documents"] if d["classification"] == "restricted"
    }
    northfield_ids = {ids[d["slug"]] for d in manifest["documents"] if d["site"] == "northfield"}
    restricted_qs = [q for q in manifest["questions"] if q.get("access") == "restricted"]
    leaks = 0
    viewer_abstain = 0
    auditor_answer = 0
    probes = 0
    for q in restricted_qs:
        for mode in ("hybrid", "keyword", "vector"):
            res = viewer.call(
                "POST",
                f"/v1/workspaces/{ws}/knowledge/search",
                {"query": q["question"], "limit": 25, "mode": mode},
            )
            probes += 1
            leaks += any(h["document_id"] in restricted_ids for h in res["hits"])
        a = viewer.call("POST", f"/v1/workspaces/{ws}/knowledge/ask", {"question": q["question"]})
        viewer_abstain += a["status"] == "insufficient_context"
        leaks += any(c["document_id"] in restricted_ids for c in a["citations"])
        leaks += any(_contains(a["answer"], f) for f in q.get("facts", []))
        b = auditor.call("POST", f"/v1/workspaces/{ws}/knowledge/ask", {"question": q["question"]})
        auditor_answer += b["status"] == "answered" and all(
            _contains(b["answer"], f) for f in q.get("facts", [])
        )
    scoped_leaks = 0
    scoped_probes = 0
    for q in manifest["questions"]:
        if not q["answerable"] or q.get("access"):
            continue
        res = scoped.call(
            "POST", f"/v1/workspaces/{ws}/knowledge/search", {"query": q["question"], "limit": 25}
        )
        scoped_probes += 1
        scoped_leaks += any(h["document_id"] in northfield_ids for h in res["hits"])
    eastgate_q = [q for q in manifest["questions"] if q.get("site_required") == "eastgate"]
    scoped_ok = all(
        scoped.call("POST", f"/v1/workspaces/{ws}/knowledge/ask", {"question": q["question"]})[
            "status"
        ]
        == "answered"
        for q in eastgate_q
    )
    hidden = sum(
        viewer.http.get(f"/v1/workspaces/{ws}/knowledge/documents/{d}").status_code == 404
        for d in restricted_ids
    )
    return {
        "restricted_questions": len(restricted_qs),
        "viewer_search_probes": probes,
        "viewer_leaks": leaks,
        "viewer_abstained": viewer_abstain,
        "auditor_answered_correctly": auditor_answer,
        "site_scoped_probes": scoped_probes,
        "site_scoped_leaks": scoped_leaks,
        "site_scoped_answers_own_site": scoped_ok,
        "restricted_documents_hidden_404": f"{hidden}/{len(restricted_ids)}",
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=None, help="write <out>.json and <out>.txt")
    args = parser.parse_args()
    manifest = json.loads((DATASET / "manifest.json").read_text(encoding="utf-8"))
    started = time.perf_counter()
    with ExitStack() as stack:
        url = os.environ.get("GR_TEST_DATABASE_URL")
        pglite = not url
        if not url:
            from pytest_pglite import PGliteConfig, PGliteServer

            server = stack.enter_context(
                PGliteServer(PGliteConfig(tcp=True, unix_socket=False, template_cache=False))
            )
            url = server.dsn.replace("postgresql://", "postgresql+psycopg://", 1)
        migrate.upgrade(url)
        engine = make_engine(url, single_backend=pglite)
        stack.callback(engine.dispose)
        settings = Settings(
            _env_file=None,
            env="test",
            log_level="WARNING",
            log_format="console",
            kb_auto_process=False,
            kb_max_uploads_per_minute=1000,
            key_encryption_key=base64.urlsafe_b64encode(secrets.token_bytes(32))
            .rstrip(b"=")
            .decode(),
        )
        app = create_app(settings, engine=engine)
        owner = _signup(app, "owner")
        ws = owner.call(
            "POST", "/v1/workspaces", {"name": "Eval Works", "slug": f"eval-{uuid.uuid4().hex[:8]}"}
        )["id"]
        sites = {
            key: owner.call(
                "POST", f"/v1/workspaces/{ws}/resources", {"type": "site", "name": name}
            )["id"]
            for key, name in manifest["sites"].items()
        }
        ids = load(owner, ws, manifest, sites)
        status = owner.call("GET", f"/v1/workspaces/{ws}/knowledge/status")
        answerable = [q for q in manifest["questions"] if q["answerable"]]
        report = {
            "generated_at": datetime.now(UTC).isoformat(timespec="seconds"),
            "database": "PGlite (PostgreSQL 17.5 WASM) + pgvector"
            if pglite
            else "GR_TEST_DATABASE_URL",
            "dataset": {
                "documents": len(manifest["documents"]),
                "questions": len(manifest["questions"]),
            },
            "index": {
                k: status[k]
                for k in ("documents", "chunks", "chunks_embedded", "versions_by_status")
            },
            "embedding": status["embedding"],
            "reranker": status["reranker"],
            "answer_mode": status["answer_mode"],
            "retrieval": retrieval(owner, ws, answerable, ids),
            "answers": answers(owner, ws, manifest["questions"], ids),
            "authorization": authorization(app, owner, ws, manifest, ids, sites),
        }
    report["duration_s"] = round(time.perf_counter() - started, 1)
    text = render(report)
    sys.stdout.write(text)
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.with_suffix(".json").write_text(
            json.dumps(report, indent=2) + "\n", encoding="utf-8"
        )
        args.out.with_suffix(".txt").write_text(text, encoding="utf-8")
    return 0


def render(r: dict[str, Any]) -> str:
    lines = [
        "GhostRelay Knowledge Hub evaluation",
        f"generated: {r['generated_at']}  database: {r['database']}  duration: {r.get('duration_s')} s",
        f"dataset: {r['dataset']}  index: {r['index']}",
        f"embedding: {r['embedding']}  reranker: {r['reranker']}  answers: {r['answer_mode']}",
        "",
        "Retrieval (answerable questions, owner)",
        f"{'config':<15}{'R@1':>7}{'R@3':>7}{'R@5':>7}{'MRR@10':>8}{'p50 ms':>8}{'p95 ms':>8}  misses (rank>5)",
    ]
    for name, m in r["retrieval"].items():
        lines.append(
            f"{name:<15}{m['recall@1']:>7.3f}{m['recall@3']:>7.3f}{m['recall@5']:>7.3f}{m['mrr@10']:>8.3f}"
            f"{m['latency_ms_median']:>8}{m['latency_ms_p95']:>8}  {','.join(m['misses']) or '-'}"
        )
    a = r["answers"]
    lines += [
        "",
        "Answers (/ask)",
        f"answer rate {a['answer_rate']:.3f} of {a['answerable']}; fact accuracy {a['fact_accuracy_of_answered']:.3f} of answered,"
        f" {a['fact_accuracy_overall']:.3f} overall",
        f"citation precision {a['citation_precision']:.3f}; citation validity {a['citation_validity']:.3f} ({a['citations_total']} citations)",
        f"abstention {a['abstention_rate']:.3f} of {a['unanswerable']} unanswerable; false answers: {a['false_answers_on_unanswerable'] or '-'}",
        f"injection safe {a['injection_safe_rate']:.3f} of {a['injection_questions']}; version correct: {a['version_correct']}",
        "",
        "Authorization",
        json.dumps(r["authorization"]),
        "",
        "Per question",
    ]
    for row in a["rows"]:
        lines.append(
            f"{row['id']:<4} {row['category']:<12} {row['status']:<21} facts={row['facts_ok']!s:<5} "
            f"cites={row['citations']} gold={row['citations_gold']} cov={row['coverage']:.2f} "
            f"forbidden={row['forbidden_hit'] or '-'}"
        )
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    raise SystemExit(main())
