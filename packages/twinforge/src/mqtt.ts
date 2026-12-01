/**
 * MQTT transport for SIMULATED telemetry (R3.3). MQTT.js client, QoS 1. Topics contain `sim`, payloads carry
 * `simulated: true`, and decoded messages are validated as untrusted input before they reach the engine.
 *
 *   gr/v1/sim/<simId>/<entityId>/<metric>   reading  {s, t, v, q, simulated: true, seq}
 *   gr/v1/sim/<simId>/config                retained {simId, seed, epochMs, periodMs, tick, simulated: true}
 *   gr/v1/sim/<simId>/control               retained {runs: ScenarioRun[], simulated: true} (twin → publisher)
 */
// Default import: the browser ESM build (dist/mqtt.esm.js) has no named `connect` export; Node has both.
import mqtt, { type IClientOptions, type MqttClient } from "mqtt";
import { z } from "zod";
import { IdentifierSchema } from "@ghostrelay/kernel/core";
import { SCENARIOS } from "./events";
import { ReadingSchema, type Reading } from "./telemetry";
import type { ScenarioRun, SimConfig } from "./simulator";

export const TOPIC_ROOT = "gr/v1/sim";
export const readingTopic = (simId: string, streamId: string): string => {
  const dot = streamId.lastIndexOf(".");
  return `${TOPIC_ROOT}/${simId}/${streamId.slice(0, dot)}/${streamId.slice(dot + 1)}`;
};
export const configTopic = (simId: string): string => `${TOPIC_ROOT}/${simId}/config`;
export const controlTopic = (simId: string): string => `${TOPIC_ROOT}/${simId}/control`;

export const MAX_MESSAGE_BYTES = 4096;

const MqttReadingSchema = ReadingSchema.extend({
  simulated: z.literal(true),
  seq: z.number().int().min(0),
}).strict();

export const SimConfigMessageSchema = z
  .object({
    simId: IdentifierSchema,
    seed: z.number().int().min(0).max(0xffffffff),
    epochMs: z.number().int().min(0),
    periodMs: z.number().int().min(100),
    tick: z.number().int().min(0),
    speed: z.number().int().min(1).max(600),
    simulated: z.literal(true),
  })
  .strict();
export type SimConfigMessage = z.infer<typeof SimConfigMessageSchema>;

export const ControlMessageSchema = z
  .object({
    runs: z
      .array(
        z
          .object({
            id: IdentifierSchema,
            scenario: z.enum(SCENARIOS),
            targetId: IdentifierSchema,
            startTick: z.number().int().min(0),
            durationTicks: z.number().int().min(1),
            cancelledAtTick: z.number().int().min(0).nullable(),
          })
          .strict(),
      )
      .max(500),
    simulated: z.literal(true),
  })
  .strict();

export function encodeReading(r: Reading, seq: number): string {
  return JSON.stringify({ s: r.s, t: r.t, v: r.v, q: r.q, simulated: true, seq });
}

export type Decoded =
  | { kind: "reading"; reading: Reading; seq: number }
  | { kind: "config"; config: SimConfigMessage }
  | { kind: "control"; runs: ScenarioRun[] }
  | { kind: "invalid"; detail: string };

/** Decode one message. The topic must match the payload (no stream spoofing across topics). */
export function decodeMessage(simId: string, topic: string, payload: Uint8Array): Decoded {
  if (payload.byteLength > MAX_MESSAGE_BYTES)
    return { kind: "invalid", detail: "message too large" };
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(payload));
  } catch {
    return { kind: "invalid", detail: "not JSON" };
  }
  if (topic === configTopic(simId)) {
    const c = SimConfigMessageSchema.safeParse(json);
    return c.success
      ? { kind: "config", config: c.data }
      : { kind: "invalid", detail: "bad config message" };
  }
  if (topic === controlTopic(simId)) {
    const c = ControlMessageSchema.safeParse(json);
    return c.success
      ? { kind: "control", runs: c.data.runs }
      : { kind: "invalid", detail: "bad control message" };
  }
  const r = MqttReadingSchema.safeParse(json);
  if (!r.success) return { kind: "invalid", detail: r.error.issues[0]?.message ?? "bad reading" };
  if (readingTopic(simId, r.data.s) !== topic)
    return { kind: "invalid", detail: "topic does not match stream" };
  const { seq, ...reading } = r.data;
  return { kind: "reading", reading, seq };
}

/** Publishes simulator output. */
export class MqttPublisher {
  private seq = 0;
  constructor(
    readonly client: MqttClient,
    readonly simId: string,
  ) {}

  async publishReadings(readings: readonly Reading[]): Promise<void> {
    await Promise.all(
      readings.map((r) =>
        this.client.publishAsync(readingTopic(this.simId, r.s), encodeReading(r, this.seq++), {
          qos: 1,
        }),
      ),
    );
  }

  async publishConfig(config: SimConfig, tick: number, speed: number): Promise<void> {
    const msg: SimConfigMessage = { ...config, tick, speed, simulated: true };
    await this.client.publishAsync(configTopic(this.simId), JSON.stringify(msg), {
      qos: 1,
      retain: true,
    });
  }
}

export interface SourceStatus {
  state: "connecting" | "connected" | "offline" | "closed";
  messages: number;
  invalid: number;
  lastMessageAt: number | null;
  lastError: string | null;
  config: SimConfigMessage | null;
}

/** Subscribes to a simulator's topics and delivers validated readings in batches. */
export class MqttTelemetrySource {
  private buffer: Reading[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  readonly status: SourceStatus = {
    state: "connecting",
    messages: 0,
    invalid: 0,
    lastMessageAt: null,
    lastError: null,
    config: null,
  };

  constructor(
    readonly client: MqttClient,
    readonly simId: string,
    private readonly onBatch: (readings: Reading[]) => void,
    private readonly handlers: {
      onConfig?: (c: SimConfigMessage) => void;
      onStatus?: (s: SourceStatus) => void;
      onControl?: (runs: ScenarioRun[]) => void;
      flushMs?: number;
      clock?: () => number;
    } = {},
  ) {}

  async start(): Promise<void> {
    const clock = this.handlers.clock ?? (() => Date.now());
    this.client.on("connect", () => {
      this.setState("connected");
    });
    this.client.on("reconnect", () => {
      this.setState("connecting");
    });
    this.client.on("offline", () => {
      this.setState("offline");
    });
    this.client.on("close", () => {
      if (this.status.state !== "closed") this.setState("offline");
    });
    this.client.on("error", (e) => {
      this.status.lastError = e.message;
      this.handlers.onStatus?.(this.status);
    });
    this.client.on("message", (topic, payload) => {
      this.status.messages++;
      this.status.lastMessageAt = clock();
      const d = decodeMessage(this.simId, topic, payload);
      if (d.kind === "reading") this.buffer.push(d.reading);
      else if (d.kind === "config") {
        this.status.config = d.config;
        this.handlers.onConfig?.(d.config);
      } else if (d.kind === "control") this.handlers.onControl?.(d.runs);
      else this.status.invalid++;
    });
    this.timer = setInterval(() => {
      this.flush();
    }, this.handlers.flushMs ?? 100);
    if (this.client.connected) this.setState("connected");
    await this.client.subscribeAsync(`${TOPIC_ROOT}/${this.simId}/#`, { qos: 1 });
  }

  flush(): void {
    if (!this.buffer.length) return;
    const batch = this.buffer;
    this.buffer = [];
    this.onBatch(batch);
  }

  /** Publish the ledger's scenario schedule so the publisher follows it (retained). */
  async publishControl(runs: readonly ScenarioRun[]): Promise<void> {
    await this.client.publishAsync(
      controlTopic(this.simId),
      JSON.stringify({ runs, simulated: true }),
      {
        qos: 1,
        retain: true,
      },
    );
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.flush();
    this.setState("closed");
    await this.client.endAsync();
  }

  private setState(state: SourceStatus["state"]): void {
    this.status.state = state;
    this.handlers.onStatus?.(this.status);
  }
}

/** MQTT 3.1.1 client with automatic reconnect (Node: mqtt://, browsers: ws://). Returns immediately. */
export function connectMqtt(url: string, options: IClientOptions = {}): MqttClient {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return mqtt.connect(url, {
    protocolVersion: 4,
    reconnectPeriod: 1000,
    connectTimeout: 5000,
    clean: true,
    clientId: `gr-twin-${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`,
    ...options,
  });
}
