/**
 * Event schema registry: payload schemas per version, pure upcasters (event migrations) and the roles
 * allowed to emit each type. Events are never rewritten; old payloads are lifted at read time (P-REPL-5).
 */
import type { z } from "zod";
import type { Payload } from "./envelope";

/**
 * `agent` is the role of AI agent principals (GhostMind, ADR 0027). It is exclusive (an admission that grants it
 * grants nothing else) and no built-in event lists it, so an agent device can only emit event types that name
 * `agent` explicitly. It can never approve, admit or remove devices, or write operational records.
 */
export const ROLES = ["owner", "admin", "operator", "field", "viewer", "auditor", "agent"] as const;
export type Role = (typeof ROLES)[number];

export interface EventDefinition {
  type: string;
  /** Required `agg.type` for this event. */
  aggregate: string;
  /** Current schema version. Every version from 1..current must have a schema. */
  current: number;
  schemas: Readonly<Record<number, z.ZodType<Payload>>>;
  /** upcasters[v] lifts a valid v payload to v + 1. Must be pure and total on valid input. */
  upcasters?: Readonly<Record<number, (payload: Payload) => Payload>>;
  /** Roles that may emit this type. */
  roles: readonly Role[];
  /** Optional payload-dependent rule, e.g. "restoring an asset to operational needs an operator". */
  allow?: (payload: Payload, roles: ReadonlySet<Role>) => boolean;
}

export type PayloadResult =
  | { kind: "ok"; payload: Payload; definition: EventDefinition }
  | { kind: "unknown" }
  | { kind: "invalid"; detail: string };

export class EventRegistry {
  private readonly definitions = new Map<string, EventDefinition>();

  register(...definitions: EventDefinition[]): this {
    for (const def of definitions) {
      if (this.definitions.has(def.type))
        throw new Error(`event type registered twice: ${def.type}`);
      for (let v = 1; v <= def.current; v++) {
        if (!def.schemas[v]) throw new Error(`${def.type}: missing schema v${String(v)}`);
        if (v < def.current && !def.upcasters?.[v])
          throw new Error(`${def.type}: missing upcaster v${String(v)}`);
      }
      this.definitions.set(def.type, def);
    }
    return this;
  }

  get(type: string): EventDefinition | undefined {
    return this.definitions.get(type);
  }

  /** Validate a payload at its declared version and upcast it to the current version. */
  validate(type: string, aggregate: string, version: number, payload: Payload): PayloadResult {
    const def = this.definitions.get(type);
    if (!def) return { kind: "unknown" };
    if (def.aggregate !== aggregate)
      return { kind: "invalid", detail: `${type} must target aggregate '${def.aggregate}'` };
    if (version > def.current) return { kind: "unknown" }; // newer peer: store and verify, do not project
    let current = payload;
    for (let v = version; v <= def.current; v++) {
      const schema = def.schemas[v];
      if (!schema) return { kind: "invalid", detail: `unsupported schema version ${String(v)}` };
      const parsed = schema.safeParse(current);
      if (!parsed.success) {
        return {
          kind: "invalid",
          detail: `${type} v${String(v)}: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`,
        };
      }
      if (v < def.current) {
        const up = def.upcasters?.[v];
        if (!up) return { kind: "invalid", detail: `missing upcaster v${String(v)}` };
        current = up(parsed.data);
      } else {
        current = parsed.data;
      }
    }
    return { kind: "ok", payload: current, definition: def };
  }
}
