/**
 * Workflow expressions (ADR 0025, spike S-05): a JSON AST interpreted by a pure evaluator. No JavaScript is
 * ever evaluated (no eval, no Function, no dynamic import). Every evaluation has a step budget and a depth
 * limit, so it always terminates (P-WF-8). Arithmetic is integer-only (safe integers), matching signed data.
 *
 * Grammar (JSON):
 *   literal            string | safe integer | boolean | null
 *   {"var": "a.b.c"}   variable lookup (missing → null), or {"var": ["a.b", default]}
 *   {"list": [e…]}     array, {"obj": {k: e}} object
 *   {"<op>": [e…]}     operator application, see OPS
 */
import type { CanonicalValue } from "@ghostrelay/kernel/core";

export type Value = CanonicalValue;
export type Expr =
  | string
  | number
  | boolean
  | null
  | { var: string | [string, Expr] }
  | { list: Expr[] }
  | { obj: Record<string, Expr> }
  | Record<string, Expr[]>;

export const DEFAULT_BUDGET = 2000;
export const MAX_DEPTH = 32;
export const MAX_STRING = 10_000;
export const MAX_LIST = 1000;

export class ExprError extends Error {
  override readonly name = "ExprError";
  constructor(
    readonly code: "Syntax" | "Type" | "Budget" | "Depth" | "Range",
    message: string,
  ) {
    super(message);
  }
}

interface OpSpec {
  min: number;
  max: number;
}
const OPS: Record<string, OpSpec> = {
  "==": { min: 2, max: 2 },
  "!=": { min: 2, max: 2 },
  "<": { min: 2, max: 2 },
  "<=": { min: 2, max: 2 },
  ">": { min: 2, max: 2 },
  ">=": { min: 2, max: 2 },
  and: { min: 1, max: 16 },
  or: { min: 1, max: 16 },
  not: { min: 1, max: 1 },
  if: { min: 3, max: 3 },
  "+": { min: 1, max: 16 },
  "-": { min: 1, max: 2 },
  "*": { min: 2, max: 16 },
  "/": { min: 2, max: 2 },
  "%": { min: 2, max: 2 },
  min: { min: 1, max: 16 },
  max: { min: 1, max: 16 },
  concat: { min: 1, max: 32 },
  lower: { min: 1, max: 1 },
  upper: { min: 1, max: 1 },
  len: { min: 1, max: 1 },
  contains: { min: 2, max: 2 },
  in: { min: 2, max: 2 },
  coalesce: { min: 1, max: 16 },
  str: { min: 1, max: 1 },
  int: { min: 1, max: 1 },
  get: { min: 2, max: 2 },
};
export const OPERATORS = Object.keys(OPS);

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Shape check without evaluation (used by the validator). Returns the referenced variable paths. */
export function checkExpr(e: unknown, depth = 0, refs: string[] = []): string[] {
  if (depth > MAX_DEPTH)
    throw new ExprError("Depth", `expression nested deeper than ${String(MAX_DEPTH)}`);
  if (e === null || typeof e === "boolean") return refs;
  if (typeof e === "string") {
    if (e.length > MAX_STRING) throw new ExprError("Range", "string literal too long");
    return refs;
  }
  if (typeof e === "number") {
    if (!Number.isSafeInteger(e))
      throw new ExprError("Type", `only safe integers are allowed, got ${String(e)}`);
    return refs;
  }
  if (!isObj(e)) throw new ExprError("Syntax", "expected a literal or an operator object");
  const keys = Object.keys(e);
  if (keys.length !== 1)
    throw new ExprError(
      "Syntax",
      `operator objects have exactly one key, got ${keys.join(", ") || "none"}`,
    );
  const op = keys[0] ?? "";
  const arg = e[op];
  if (op === "var") {
    const path: unknown = Array.isArray(arg) ? arg[0] : arg;
    if (typeof path !== "string" || !/^[A-Za-z_][\w-]*(\.[\w-]+)*$/.test(path))
      throw new ExprError("Syntax", `bad variable path ${JSON.stringify(path)}`);
    if (Array.isArray(arg)) {
      if (arg.length !== 2) throw new ExprError("Syntax", "var with default takes [path, default]");
      checkExpr(arg[1], depth + 1, refs);
    }
    refs.push(path);
    return refs;
  }
  if (op === "list") {
    if (!Array.isArray(arg) || arg.length > MAX_LIST)
      throw new ExprError("Syntax", "list takes an array");
    for (const x of arg) checkExpr(x, depth + 1, refs);
    return refs;
  }
  if (op === "obj") {
    if (!isObj(arg)) throw new ExprError("Syntax", "obj takes an object");
    for (const x of Object.values(arg)) checkExpr(x, depth + 1, refs);
    return refs;
  }
  const spec = OPS[op];
  if (!spec) throw new ExprError("Syntax", `unknown operator ${op}`);
  if (!Array.isArray(arg)) throw new ExprError("Syntax", `${op} takes an array of arguments`);
  if (arg.length < spec.min || arg.length > spec.max)
    throw new ExprError("Syntax", `${op} takes ${String(spec.min)}–${String(spec.max)} arguments`);
  for (const x of arg) checkExpr(x, depth + 1, refs);
  return refs;
}

export interface EvalOptions {
  budget?: number;
}

export interface EvalResult {
  value: Value;
  steps: number;
}

function lookup(scope: Value, path: string): Value {
  let cur: Value = scope;
  for (const part of path.split(".")) {
    if (isObj(cur) && Object.hasOwn(cur, part)) cur = (cur as Record<string, Value>)[part] ?? null;
    else if (Array.isArray(cur) && /^\d+$/.test(part)) cur = cur[Number(part)] ?? null;
    else return null;
  }
  return cur;
}

function int(v: Value, op: string): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v))
    throw new ExprError("Type", `${op} needs integers`);
  return v;
}

function safe(n: number, op: string): number {
  if (!Number.isSafeInteger(n))
    throw new ExprError("Range", `${op} overflowed the safe integer range`);
  return n;
}

export function toText(v: Value): string {
  if (v === null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return JSON.stringify(v);
}

function equal(a: Value, b: Value): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function compare(a: Value, b: Value, op: string): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "string" && typeof b === "string") return a < b ? -1 : a > b ? 1 : 0;
  throw new ExprError("Type", `${op} compares two integers or two strings`);
}

/** Evaluate with a step budget. Throws ExprError on syntax, type, range, depth or budget errors. */
export function evaluate(e: Expr, scope: Value, options: EvalOptions = {}): EvalResult {
  const budget = options.budget ?? DEFAULT_BUDGET;
  let steps = 0;
  const ev = (x: Expr, depth: number): Value => {
    if (++steps > budget)
      throw new ExprError("Budget", `expression exceeded its budget of ${String(budget)} steps`);
    if (depth > MAX_DEPTH) throw new ExprError("Depth", "expression too deep");
    if (x === null || typeof x === "boolean") return x;
    if (typeof x === "string") return x;
    if (typeof x === "number") {
      if (!Number.isSafeInteger(x)) throw new ExprError("Type", "only safe integers are allowed");
      return x;
    }
    if (!isObj(x)) throw new ExprError("Syntax", "bad expression");
    const keys = Object.keys(x);
    if (keys.length !== 1) throw new ExprError("Syntax", "operator objects have exactly one key");
    const op = keys[0] ?? "";
    const arg = (x as Record<string, unknown>)[op];
    if (op === "var") {
      // Found by the termination property test: a non-string path used to throw a TypeError in String().
      const path: unknown = Array.isArray(arg) ? arg[0] : arg;
      if (typeof path !== "string") throw new ExprError("Syntax", "variable paths are strings");
      const v = lookup(scope, path);
      if (Array.isArray(arg)) return v ?? ev(arg[1] as Expr, depth + 1);
      return v;
    }
    if (op === "list") {
      if (!Array.isArray(arg) || arg.length > MAX_LIST)
        throw new ExprError("Syntax", "list takes an array");
      return arg.map((a) => ev(a as Expr, depth + 1));
    }
    if (op === "obj") {
      if (!isObj(arg)) throw new ExprError("Syntax", "obj takes an object");
      const out: Record<string, Value> = {};
      for (const [k, v] of Object.entries(arg)) out[k] = ev(v as Expr, depth + 1);
      return out;
    }
    const spec = OPS[op];
    if (!spec || !Array.isArray(arg)) throw new ExprError("Syntax", `unknown operator ${op}`);
    if (arg.length < spec.min || arg.length > spec.max)
      throw new ExprError("Syntax", `${op}: wrong number of arguments`);
    const args = arg as Expr[];
    const a = (i: number) => ev(args[i] as Expr, depth + 1);
    switch (op) {
      case "and": {
        let last: Value = true;
        for (let i = 0; i < args.length; i++) {
          last = a(i);
          if (!truthy(last)) return false;
        }
        return truthy(last);
      }
      case "or":
        for (let i = 0; i < args.length; i++) if (truthy(a(i))) return true;
        return false;
      case "if":
        return truthy(a(0)) ? a(1) : a(2);
      case "coalesce":
        for (let i = 0; i < args.length; i++) {
          const v = a(i);
          if (v !== null) return v;
        }
        return null;
    }
    const vals = args.map((_, i) => a(i));
    const [x0, x1] = [vals[0] ?? null, vals[1] ?? null];
    switch (op) {
      case "==":
        return equal(x0, x1);
      case "!=":
        return !equal(x0, x1);
      case "<":
        return compare(x0, x1, op) < 0;
      case "<=":
        return compare(x0, x1, op) <= 0;
      case ">":
        return compare(x0, x1, op) > 0;
      case ">=":
        return compare(x0, x1, op) >= 0;
      case "not":
        return !truthy(x0);
      case "+":
        return safe(
          vals.reduce<number>((s, v) => s + int(v, op), 0),
          op,
        );
      case "-":
        return vals.length === 1 ? safe(-int(x0, op), op) : safe(int(x0, op) - int(x1, op), op);
      case "*":
        return safe(
          vals.reduce<number>((s, v) => s * int(v, op), 1),
          op,
        );
      case "/": {
        const d = int(x1, op);
        if (d === 0) throw new ExprError("Range", "division by zero");
        return Math.trunc(int(x0, op) / d);
      }
      case "%": {
        const d = int(x1, op);
        if (d === 0) throw new ExprError("Range", "modulo by zero");
        return int(x0, op) % d;
      }
      case "min":
        return Math.min(...vals.map((v) => int(v, op)));
      case "max":
        return Math.max(...vals.map((v) => int(v, op)));
      case "concat": {
        const s = vals.map(toText).join("");
        if (s.length > MAX_STRING) throw new ExprError("Range", "string too long");
        return s;
      }
      case "lower":
        return toText(x0).toLowerCase();
      case "upper":
        return toText(x0).toUpperCase();
      case "len":
        if (typeof x0 === "string" || Array.isArray(x0)) return x0.length;
        if (isObj(x0)) return Object.keys(x0).length;
        return 0;
      case "contains":
        if (typeof x0 === "string") return x0.includes(toText(x1));
        if (Array.isArray(x0)) return x0.some((v) => equal(v, x1));
        return false;
      case "in":
        return Array.isArray(x1)
          ? x1.some((v) => equal(v, x0))
          : typeof x1 === "string"
            ? x1.includes(toText(x0))
            : false;
      case "str":
        return toText(x0);
      case "int": {
        if (typeof x0 === "number") return int(x0, op);
        const n = Number.parseInt(toText(x0), 10);
        return Number.isSafeInteger(n) ? n : null;
      }
      case "get": {
        if (isObj(x0)) return (x0 as Record<string, Value>)[toText(x1)] ?? null;
        if (Array.isArray(x0) && typeof x1 === "number") return x0[x1] ?? null;
        return null;
      }
    }
    throw new ExprError("Syntax", `unknown operator ${op}`);
  };
  const value = ev(e, 0);
  return { value, steps };
}

export function truthy(v: Value): boolean {
  if (v === null || v === false || v === 0 || v === "") return false;
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

// ------------------------------------------------------------------ templates

const TEMPLATE = /\{\{\s*([A-Za-z_][\w-]*(?:\.[\w-]+)*)\s*\}\}/g;

/** Variable paths referenced by a `{{path}}` template. */
export function templateRefs(t: string): string[] {
  return [...t.matchAll(TEMPLATE)].map((m) => m[1] ?? "");
}

/** Render `{{path}}` placeholders by lookup only (no expressions, no code). */
export function renderTemplate(t: string, scope: Value, maxLength = 4000): string {
  const out = t.replace(TEMPLATE, (_m, path: string) => toText(lookup(scope, path)));
  return out.length > maxLength ? out.slice(0, maxLength) : out;
}

/** Make arbitrary JSON (e.g. an HTTP response) canonical: non-integers become strings, depth and size bounded. */
export function sanitize(v: unknown, depth = 0): Value {
  if (depth > 12) return "[truncated]";
  if (v === null || v === undefined) return null;
  if (typeof v === "string") return v.length > 2000 ? `${v.slice(0, 2000)}…` : v;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isSafeInteger(v) ? v : String(v);
  if (Array.isArray(v)) return v.slice(0, 100).map((x) => sanitize(x, depth + 1));
  if (typeof v === "object") {
    const out: Record<string, Value> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 100))
      out[k] = sanitize(x, depth + 1);
    return out;
  }
  return typeof v === "bigint" ? v.toString() : "[unsupported]"; // functions, symbols: never stored
}
