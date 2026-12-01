/** Expressions (P-WF-8), validator and compiler (R1, R2). */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { compile, findCycle } from "./compile";
import { evaluate, ExprError, renderTemplate, sanitize, type Expr } from "./expr";
import { TEMPLATES, EQUIPMENT_ANOMALY } from "./templates";
import type { WorkflowGraphInput } from "./schema";

const scope = {
  trigger: { payload: { severity: "crit", value: 12_000, entityId: "dr-02" } },
  vars: { n: 3 },
  nodes: {},
  instance: {},
};

describe("expressions", () => {
  it("evaluates comparisons, logic, arithmetic and strings with integer semantics", () => {
    expect(evaluate({ "==": [{ var: "trigger.payload.severity" }, "crit"] }, scope).value).toBe(
      true,
    );
    expect(
      evaluate(
        { and: [{ ">": [{ var: "trigger.payload.value" }, 11_000] }, { "<": [1, 2] }] },
        scope,
      ).value,
    ).toBe(true);
    expect(evaluate({ "/": [7, 2] }, scope).value).toBe(3);
    expect(evaluate({ "-": [{ var: "vars.n" }] }, scope).value).toBe(-3);
    expect(evaluate({ concat: ["x", 1, true, null] }, scope).value).toBe("x1true");
    expect(evaluate({ var: ["missing.path", "default"] }, scope).value).toBe("default");
    expect(
      evaluate({ if: [{ in: ["dr", { var: "trigger.payload.entityId" }] }, "yes", "no"] }, scope)
        .value,
    ).toBe("yes");
    expect(evaluate({ obj: { a: { list: [1, { "+": [1, 1] }] } } }, scope).value).toEqual({
      a: [1, 2],
    });
  });

  it("rejects floats, unknown operators, overflow and division by zero", () => {
    expect(() => evaluate(1.5, scope)).toThrow(ExprError);
    expect(() => evaluate({ eval: ["1"] }, scope)).toThrow(/unknown operator/);
    expect(() => evaluate({ "*": [Number.MAX_SAFE_INTEGER, 2] }, scope)).toThrow(/overflow/);
    expect(() => evaluate({ "/": [1, 0] }, scope)).toThrow(/division/);
  });

  it("variable lookup cannot reach prototypes", () => {
    expect(evaluate({ var: "trigger.constructor" }, scope).value).toBeNull();
    expect(evaluate({ var: "trigger.__proto__" }, scope).value).toBeNull();
    expect(renderTemplate("{{trigger.toString}}", scope)).toBe("");
  });

  // Arbitrary JSON thrown at the evaluator: it returns a value or throws ExprError, within the budget.
  const arbJson = fc.letrec((tie) => ({
    leaf: fc.oneof(
      fc.integer(),
      fc.boolean(),
      fc.constant(null),
      fc.string({ maxLength: 8 }),
      fc.double(),
    ),
    node: fc.oneof(
      { depthSize: "small" },
      tie("leaf"),
      fc.array(tie("node"), { maxLength: 4 }),
      fc.dictionary(
        fc.constantFrom(
          "+",
          "*",
          "and",
          "or",
          "var",
          "if",
          "==",
          "<",
          "concat",
          "list",
          "obj",
          "len",
          "not",
          "max",
          "x",
        ),
        fc.array(tie("node"), { maxLength: 4 }),
        { maxKeys: 2 },
      ),
    ),
  })).node;

  it("always terminates within its budget on arbitrary input (P-WF-8)", () => {
    fc.assert(
      fc.property(arbJson, fc.integer({ min: 1, max: 300 }), (e, budget) => {
        try {
          const r = evaluate(e as Expr, scope, { budget });
          expect(r.steps).toBeLessThanOrEqual(budget);
        } catch (err) {
          expect(err).toBeInstanceOf(ExprError);
        }
      }),
      { numRuns: 2000 },
    );
  });

  it("an exponential expression tree hits the budget instead of running away", () => {
    let e: Expr = 1;
    for (let i = 0; i < 25; i++) e = { "+": [e, e] };
    expect(() => evaluate(e, scope, { budget: 2000 })).toThrow(/budget/);
  });

  it("sanitizes untrusted JSON into canonical values", () => {
    expect(sanitize({ a: 1.5, b: [1, "x", { c: null }], d: undefined })).toEqual({
      a: "1.5",
      b: [1, "x", { c: null }],
      d: null,
    });
  });
});

const tiny = (over: Partial<WorkflowGraphInput> = {}): WorkflowGraphInput => ({
  schemaVersion: 1,
  name: "t",
  nodes: [
    { id: "start", type: "trigger.manual", label: "Start", position: { x: 0, y: 0 }, config: {} },
    {
      id: "check",
      type: "condition",
      label: "Check",
      position: { x: 0, y: 1 },
      config: { expr: { "==": [{ var: "trigger.input.x" }, 1] } },
    },
    { id: "a", type: "notify", label: "A", position: { x: 0, y: 2 }, config: { title: "x" } },
    { id: "end", type: "end", label: "End", position: { x: 0, y: 3 }, config: {} },
  ],
  edges: [
    { id: "1", source: "start", sourcePort: "next", target: "check" },
    { id: "2", source: "check", sourcePort: "true", target: "a" },
    { id: "3", source: "a", sourcePort: "next", target: "end" },
  ],
  ...over,
});

describe("validator and compiler", () => {
  it("every template compiles and the IR hash is stable", () => {
    for (const t of TEMPLATES) {
      const r = compile(t.graph);
      expect(r.ok, `${t.id}: ${JSON.stringify(r.issues)}`).toBe(true);
      const again = compile(JSON.parse(JSON.stringify(t.graph)));
      if (r.ok && again.ok) expect(again.ir.hash).toBe(r.ir.hash);
    }
  });

  it("classifies locality and binds approvals to off-node actions in the anomaly workflow", () => {
    const r = compile(EQUIPMENT_ANOMALY.graph);
    if (!r.ok) throw new Error("compile failed");
    expect(r.ir.nodes["inspect"]?.locality).toBe("offline");
    expect(r.ir.nodes["investigate"]?.locality).toBe("cloud");
    expect(r.ir.nodes["investigate"]?.guardedBy).toEqual(["approve"]);
    expect(r.ir.nodes["approve"]?.guards).toEqual(["investigate"]);
    expect(r.ir.nodes["inspect"]?.idempotency).toBe("natural");
  });

  it("reports cycles, unreachable nodes, missing triggers, bad ports and bad references per node", () => {
    const cyc = compile(
      tiny({
        edges: [...tiny().edges, { id: "4", source: "a", sourcePort: "next", target: "check" }],
      }),
    );
    expect(cyc.ok).toBe(false);
    expect(cyc.issues.map((i) => i.code)).toContain("port-taken");
    const cyc2 = compile({
      ...tiny(),
      nodes: [
        ...tiny().nodes,
        { id: "b", type: "notify", label: "B", position: { x: 1, y: 1 }, config: { title: "b" } },
      ],
      edges: [
        ...tiny().edges.slice(0, 2),
        { id: "3", source: "a", sourcePort: "next", target: "b" },
        { id: "5", source: "b", sourcePort: "next", target: "check" },
      ],
    });
    expect(cyc2.issues.find((i) => i.code === "cycle")?.message).toMatch(/check|a|b/);
    const unreachable = compile(tiny({ edges: tiny().edges.slice(0, 2) }));
    expect(unreachable.issues.filter((i) => i.code === "unreachable").map((i) => i.nodeId)).toEqual(
      ["end"],
    );
    const noTrigger = compile({
      ...tiny(),
      nodes: tiny().nodes.slice(1),
      edges: tiny().edges.slice(1),
    });
    expect(noTrigger.issues.map((i) => i.code)).toContain("no-trigger");
    const badPort = compile(
      tiny({
        edges: [...tiny().edges, { id: "4", source: "check", sourcePort: "maybe", target: "end" }],
      }),
    );
    expect(badPort.issues.map((i) => i.code)).toContain("bad-port");
    const badRef = compile({
      ...tiny(),
      nodes: tiny().nodes.map((n) =>
        n.id === "a" ? { ...n, config: { title: "{{nodes.end.x}} {{secrets.key}}" } } : n,
      ),
    });
    expect(badRef.issues.filter((i) => i.code === "bad-ref").length).toBe(2);
    const floaty = compile({
      ...tiny(),
      nodes: tiny().nodes.map((n) =>
        n.id === "check" ? { ...n, config: { expr: { "<": [1.5, 2] } } } : n,
      ),
    });
    expect(floaty.ok).toBe(false);
  });

  it("requires an approval on every path to HTTP and AI nodes, and allowlisted origins", () => {
    const g = tiny({
      nodes: [
        ...tiny().nodes,
        {
          id: "hook",
          type: "http",
          label: "Hook",
          position: { x: 1, y: 1 },
          config: { method: "POST", url: "https://hooks.example.org/x" },
        },
      ],
      edges: [...tiny().edges, { id: "4", source: "check", sourcePort: "false", target: "hook" }],
    });
    const r = compile(g);
    expect(
      r.issues
        .filter((i) => i.nodeId === "hook" && i.severity === "error")
        .map((i) => i.code)
        .sort(),
    ).toEqual(["origin", "unguarded"]);
  });

  it("rejects unknown node types and fields (schema v1 is strict)", () => {
    expect(
      compile({
        ...tiny(),
        nodes: [
          ...tiny().nodes,
          {
            id: "x",
            type: "javascript",
            label: "x",
            position: { x: 0, y: 0 },
            config: { code: "process.exit()" },
          },
        ],
      }).ok,
    ).toBe(false);
    expect(compile({ ...tiny(), extra: true }).ok).toBe(false);
    expect(compile({ ...tiny(), schemaVersion: 2 }).ok).toBe(false);
  });

  it("cycle detection agrees with a reference transitive-closure check on random graphs", () => {
    fc.assert(
      fc.property(
        fc
          .integer({ min: 1, max: 9 })
          .chain((n) =>
            fc.tuple(
              fc.constant(n),
              fc.array(fc.tuple(fc.nat(n - 1), fc.nat(n - 1)), { maxLength: 20 }),
            ),
          ),
        ([n, edges]) => {
          const nodes = Array.from({ length: n }, (_, i) => String(i));
          const succ = (x: string) =>
            edges.filter(([a]) => String(a) === x).map(([, b]) => String(b));
          // Reference: a cycle exists iff some node reaches itself (Floyd–Warshall style closure).
          const reach = nodes.map((a) =>
            nodes.map((b) => edges.some(([x, y]) => String(x) === a && String(y) === b)),
          );
          for (let k = 0; k < n; k++)
            for (let i = 0; i < n; i++)
              for (let j = 0; j < n; j++) if (reach[i]?.[k] && reach[k]?.[j]) reach[i]![j] = true;
          const reference = nodes.some((_, i) => reach[i]?.[i] === true);
          const found = findCycle(nodes, succ);
          expect(found !== null).toBe(reference);
          if (found)
            for (let i = 0; i + 1 < found.length; i++)
              expect(succ(found[i]!)).toContain(found[i + 1]);
        },
      ),
      { numRuns: 1000 },
    );
  });
});
