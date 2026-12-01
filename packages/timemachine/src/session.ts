/**
 * Session records (requirements R9.3). `replay.session.recorded` stores metadata only: mode, cut kind, the
 * cut's digest, the anchoring event and the override hash. It never stores state or overrides, and it is
 * written by an explicit call, never by replay, playback or a fork (P-REPL-2).
 */
import { z } from "zod";
import {
  IdentifierSchema,
  asText,
  type EventDefinition,
  type Payload,
  type Projector,
  type Role,
} from "@ghostrelay/kernel/core";
import type { Cut } from "./cut";
import { cutDigest } from "./snapshots";

export const SESSION_EVENT = "replay.session.recorded";
export const SESSION_TABLE = "tm_sessions";
export const SESSION_MODES = [
  "point-in-time",
  "playback",
  "comparison",
  "scenario",
  "investigation",
] as const;
export type SessionMode = (typeof SESSION_MODES)[number];

const hex64 = z.string().regex(/^[0-9a-f]{64}$/);

const SessionPayload = z
  .object({
    sessionId: IdentifierSchema,
    mode: z.enum(SESSION_MODES),
    cutKind: z.enum(["causal", "position", "axis", "occurred", "received"]),
    /** Event the view was anchored on (causal cuts), else null. */
    atEvent: hex64.nullable(),
    cutDigest: hex64,
    overridesHash: hex64.nullable(),
    simulated: z.boolean(),
  })
  .strict();

const asPayload = (s: z.ZodType): z.ZodType<Payload> => s as unknown as z.ZodType<Payload>;

export const SESSION_ROLES: readonly Role[] = ["owner", "admin", "operator", "auditor"];

export const SESSION_EVENTS: EventDefinition[] = [
  {
    type: SESSION_EVENT,
    aggregate: "replay_session",
    current: 1,
    schemas: { 1: asPayload(SessionPayload) },
    roles: SESSION_ROLES,
  },
];

/** Read model of session records so the UI can list them. Not used by replays. */
export const sessionProjector: Projector = {
  name: "timemachine.sessions",
  version: 1,
  tables: [SESSION_TABLE],
  handles: [SESSION_EVENT],
  apply(event, ctx) {
    const p = event.payload;
    ctx.put(SESSION_TABLE, {
      id: asText(p["sessionId"]),
      mode: p["mode"] ?? null,
      cutKind: p["cutKind"] ?? null,
      atEvent: p["atEvent"] ?? null,
      cutDigest: p["cutDigest"] ?? null,
      overridesHash: p["overridesHash"] ?? null,
      simulated: p["simulated"] === true,
      actor: event.header.actor,
      event: event.id,
    });
  },
};

/** The part of the kernel that records a session. Kept separate from `LedgerView`, which cannot write. */
export interface Appender {
  append(command: {
    type: string;
    aggregate: { type: string; id: string };
    payload: Payload;
  }): Promise<{ id: string }>;
}

export interface SessionInput {
  sessionId: string;
  mode: SessionMode;
  cut: Cut;
  overridesHash: string | null;
  simulated: boolean;
}

export async function recordSession(appender: Appender, input: SessionInput): Promise<string> {
  const at = input.cut.kind === "causal" ? (input.cut.ids[0] ?? null) : null;
  const payload = SessionPayload.parse({
    sessionId: input.sessionId,
    mode: input.mode,
    cutKind: input.cut.kind,
    atEvent: at,
    cutDigest: cutDigest(input.cut),
    overridesHash: input.overridesHash,
    simulated: input.simulated,
  }) as Payload;
  const e = await appender.append({
    type: SESSION_EVENT,
    aggregate: { type: "replay_session", id: input.sessionId },
    payload,
  });
  return e.id;
}
