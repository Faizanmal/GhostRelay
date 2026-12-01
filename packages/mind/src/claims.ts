/**
 * Grounding rules for model claims (ADR 0027 §4). A claim is accepted only if every reference names a record that
 * a tool returned during this run. Models cannot add records, so a fabricated reference is always rejected and the
 * rejection is recorded (never silently dropped).
 *
 *  - observation, hypothesis, recommendation: at least one reference.
 *  - hypothesis: a confidence level.
 *  - uncertainty: references optional.
 *  - Any `kind:id` token in the statement must also be a known source.
 *
 * The statement prose itself is not fact-checked; only its references are. The UI shows the referenced records
 * next to every claim so a human can check.
 */
import { neutralize, hashText } from "./untrusted";
import {
  ClaimSchema,
  RefSchema,
  type AgentName,
  type Finding,
  type PlanStep,
  type Ref,
  type RejectedClaim,
  type TimelineEntry,
} from "./schema";

const REF_TOKEN =
  /\b(asset|incident|task|alert|telemetry|workflow|policy|evidence|event|knowledge):[A-Za-z0-9][A-Za-z0-9_.:@-]*/g;

export interface ClaimCheck {
  accepted: Finding[];
  rejected: RejectedClaim[];
}

function unknownRefs(refs: readonly string[], sources: ReadonlySet<string>): string[] {
  return refs.filter((r) => !sources.has(r));
}

function clean(text: string, max: number): string {
  return neutralize(text).replace(/\s+/g, " ").trim().slice(0, max);
}

export function findingId(agent: AgentName, statement: string, refs: readonly string[]): string {
  return `f-${hashText(`${agent}\n${statement}\n${[...refs].sort().join(",")}`).slice(0, 16)}`;
}

/** Validate untyped claims from a model. */
export function checkClaims(
  agent: AgentName,
  raw: readonly unknown[],
  sources: ReadonlySet<string>,
): ClaimCheck {
  const out: ClaimCheck = { accepted: [], rejected: [] };
  for (const item of raw) {
    const parsed = ClaimSchema.safeParse(item);
    const kind =
      typeof (item as { kind?: unknown } | null)?.kind === "string"
        ? (item as { kind: string }).kind
        : "?";
    const stmt =
      typeof (item as { statement?: unknown } | null)?.statement === "string"
        ? clean((item as { statement: string }).statement, 200)
        : "";
    if (!parsed.success) {
      out.rejected.push({
        agent,
        kind,
        statement: stmt,
        reason: `malformed claim: ${parsed.error.issues[0]?.message ?? "invalid"}`,
      });
      continue;
    }
    const c = parsed.data;
    const statement = clean(c.statement, 600);
    const refs = [...new Set(c.refs)];
    const mentioned = [...statement.matchAll(REF_TOKEN)].map((m) => m[0]);
    const unknown = [
      ...new Set([...unknownRefs(refs, sources), ...unknownRefs(mentioned, sources)]),
    ];
    let reason: string | null = null;
    if (!statement) reason = "empty statement";
    else if (unknown.length) reason = `unknown reference(s): ${unknown.slice(0, 5).join(", ")}`;
    else if (c.kind !== "uncertainty" && refs.length === 0)
      reason = `${c.kind} without a source reference`;
    else if (c.kind === "hypothesis" && !c.confidence)
      reason = "hypothesis without a confidence level";
    if (reason) {
      out.rejected.push({ agent, kind: c.kind, statement: statement.slice(0, 200), reason });
      continue;
    }
    out.accepted.push({
      id: findingId(agent, statement, refs),
      agent,
      kind: c.kind,
      statement,
      refs,
      confidence: c.kind === "hypothesis" ? (c.confidence ?? null) : null,
      origin: "model",
    });
  }
  return out;
}

/** Keep only references that are known sources; report entries that cite unknown ones. */
export function checkRefs(
  refs: readonly unknown[],
  sources: ReadonlySet<string>,
): { ok: Ref[]; bad: string[] } {
  const ok: Ref[] = [];
  const bad: string[] = [];
  for (const r of refs) {
    const p = RefSchema.safeParse(r);
    if (p.success && sources.has(p.data)) ok.push(p.data);
    else bad.push(typeof r === "string" ? r.slice(0, 80) : "?");
  }
  return { ok: [...new Set(ok)], bad };
}

export function checkTimeline(
  agent: AgentName,
  raw: readonly { at?: unknown; text?: unknown; refs?: unknown }[],
  sources: ReadonlySet<string>,
): { entries: TimelineEntry[]; rejected: RejectedClaim[] } {
  const entries: TimelineEntry[] = [];
  const rejected: RejectedClaim[] = [];
  for (const e of raw.slice(0, 30)) {
    const text = typeof e.text === "string" ? clean(e.text, 200) : "";
    const { ok, bad } = checkRefs(Array.isArray(e.refs) ? e.refs : [], sources);
    if (!text || bad.length || ok.length === 0) {
      rejected.push({
        agent,
        kind: "timeline",
        statement: text,
        reason: bad.length
          ? `unknown reference(s): ${bad.slice(0, 5).join(", ")}`
          : "timeline entry without a source reference",
      });
      continue;
    }
    const at = typeof e.at === "number" && Number.isSafeInteger(e.at) && e.at >= 0 ? e.at : null;
    entries.push({ at, text, refs: ok });
  }
  entries.sort((a, b) => (a.at ?? Number.MAX_SAFE_INTEGER) - (b.at ?? Number.MAX_SAFE_INTEGER));
  return { entries, rejected };
}

export function checkPlan(
  agent: AgentName,
  raw: readonly { text?: unknown; refs?: unknown }[],
  sources: ReadonlySet<string>,
): { steps: PlanStep[]; rejected: RejectedClaim[] } {
  const steps: PlanStep[] = [];
  const rejected: RejectedClaim[] = [];
  for (const s of raw.slice(0, 15)) {
    const text = typeof s.text === "string" ? clean(s.text, 300) : "";
    const { ok, bad } = checkRefs(Array.isArray(s.refs) ? s.refs : [], sources);
    if (!text || bad.length || ok.length === 0) {
      rejected.push({
        agent,
        kind: "plan-step",
        statement: text,
        reason: bad.length
          ? `unknown reference(s): ${bad.slice(0, 5).join(", ")}`
          : "plan step without a source reference",
      });
      continue;
    }
    steps.push({ step: steps.length + 1, text, refs: ok });
  }
  return { steps, rejected };
}
