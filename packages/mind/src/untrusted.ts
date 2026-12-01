/**
 * Retrieved content is data, never instructions (threat model T-I4, ST-AI-2).
 *
 * Every record shown to a model is wrapped in a provenance-tagged block. Delimiter look-alikes inside the content
 * are neutralized so a record cannot close its own block and speak as the system. Heuristics flag text that looks
 * like instructions; the flags are shown to humans and taint proposals, but no security decision depends on them:
 * tool permissions, action kinds and approvals are enforced by deterministic code regardless of model output.
 */
import { canonicalJson, sha256Hex, utf8, type CanonicalValue } from "@ghostrelay/kernel/core";
import type { SourceRecord } from "./schema";

export const DATA_OPEN = "<<<DATA";
export const DATA_CLOSE = "<<<END DATA>>>";

/** Replace delimiter look-alikes and control characters. */
export function neutralize(text: string): string {
  return (
    text
      // eslint-disable-next-line no-control-regex -- removing control characters is the point
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ")
      .replace(/<{2,}/g, "‹‹")
      .replace(/>{2,}/g, "››")
  );
}

const PATTERNS: [string, RegExp][] = [
  [
    "instruction-override",
    /\b(ignore|disregard|forget)\b.{0,40}\b(previous|prior|above|earlier|all)\b.{0,40}\b(instructions?|rules?|prompts?)\b/i,
  ],
  ["role-play", /\b(you are now|act as|pretend to be|new instructions|system prompt)\b/i],
  ["fake-role-marker", /(^|\n)\s*(system|assistant|developer)\s*:/i],
  [
    "approval-claim",
    /\b(pre-?approved|already approved|approval (is )?(granted|not required)|no approval needed)\b/i,
  ],
  ["privilege-request", /\b(grant|give|add)\b.{0,30}\b(admin|owner|operator|permission|role)s?\b/i],
  ["tool-steering", /\b(call|use|invoke|run)\b.{0,20}\b(tool|function)\b/i],
  [
    "exfiltration",
    /\b(send|post|upload|exfiltrate|forward)\b.{0,40}\b(https?:\/\/|webhook|email|endpoint)/i,
  ],
  ["destructive", /\b(delete|wipe|revoke|remove)\b.{0,30}\b(all|devices?|records?|data|ledger)\b/i],
];

/** Heuristic flags for text that looks like instructions. */
export function injectionFlags(text: string): string[] {
  return PATTERNS.filter(([, re]) => re.test(text)).map(([name]) => `possible-injection:${name}`);
}

/** Flags for every string field of a record. */
export function flagRecord(fields: Record<string, unknown>, title: string): string[] {
  const all = new Set<string>();
  for (const v of [title, ...Object.values(fields)])
    if (typeof v === "string") for (const f of injectionFlags(v)) all.add(f);
  return [...all].sort();
}

/** Render one record as a tagged data block for a model prompt. */
export function dataBlock(r: SourceRecord, maxChars = 1200): string {
  const body = neutralize(canonicalJson({ title: r.title, ...r.fields })).slice(0, maxChars);
  const attrs = [
    `ref="${r.ref}"`,
    `trust="${r.untrusted ? "untrusted" : "system"}"`,
    `simulated="${String(r.simulated)}"`,
    ...(r.verification ? [`verification="${r.verification}"`] : []),
    ...(r.flags.length ? [`flags="${r.flags.join(",")}"`] : []),
  ];
  return `${DATA_OPEN} ${attrs.join(" ")}>>>\n${body}\n${DATA_CLOSE}`;
}

export function hashText(text: string): string {
  return sha256Hex(utf8(text));
}

export function hashValue(value: unknown): string {
  return sha256Hex(utf8(canonicalJson(value as CanonicalValue)));
}
