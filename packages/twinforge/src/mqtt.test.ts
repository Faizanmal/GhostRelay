/**
 * MQTT end to end (R3.3) through a real broker (aedes, in process) over TCP and WebSocket: the publisher's
 * readings arrive bit-identical to direct simulation, spoofed or non-simulated messages are rejected, the
 * control topic drives the publisher's schedule, and the subscriber resumes after a broker restart.
 */
import { afterEach, describe, expect, it } from "vitest";
import { connectMqtt, decodeMessage, MqttTelemetrySource, readingTopic } from "./mqtt";
import { startDevBroker, type DevBroker } from "./node/broker";
import { runPublisher } from "./node/publisher";
import { demoModel } from "./seed";
import { Simulator } from "./simulator";
import type { Reading } from "./telemetry";

const config = { simId: "sim-test", seed: 7, epochMs: 1_800_000_000_000, periodMs: 1000 };
const brokers: DevBroker[] = [];
afterEach(async () => {
  while (brokers.length) await brokers.pop()?.close();
});

async function broker(tcpPort = 0, wsPort = 0): Promise<DevBroker> {
  const b = await startDevBroker({ tcpPort, wsPort });
  brokers.push(b);
  return b;
}

const until = async (check: () => boolean, ms = 30_000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe("MQTT simulator transport", () => {
  it("delivers bit-identical simulated readings over TCP and WebSocket", async () => {
    const b = await broker();
    const received: Reading[] = [];
    const wsReceived: Reading[] = [];
    const sub = new MqttTelemetrySource(
      connectMqtt(`mqtt://127.0.0.1:${String(b.tcpPort)}`),
      config.simId,
      (batch) => received.push(...batch),
    );
    const wsSub = new MqttTelemetrySource(
      connectMqtt(`ws://127.0.0.1:${String(b.wsPort)}/mqtt`),
      config.simId,
      (batch) => wsReceived.push(...batch),
    );
    await sub.start();
    await wsSub.start();
    await until(() => sub.status.state === "connected" && wsSub.status.state === "connected");
    const pubClient = connectMqtt(`mqtt://127.0.0.1:${String(b.tcpPort)}`);
    await new Promise<void>((r) =>
      pubClient.once("connect", () => {
        r();
      }),
    );
    const handle = await runPublisher({
      client: pubClient,
      config,
      speed: 200,
      startTick: 0,
      ticks: 20,
      runs: [],
      followControl: false,
    });
    await handle.done;
    const expected = Array.from({ length: 20 }, (_, i) =>
      new Simulator(config, demoModel(), []).sampleTick(i),
    ).flat();
    await until(() => received.length >= expected.length && wsReceived.length >= expected.length);
    const key = (r: Reading) => `${r.s}@${String(r.t)}`;
    const sort = (l: Reading[]) => [...l].sort((x, y) => (key(x) < key(y) ? -1 : 1));
    expect(sort(received)).toEqual(sort(expected));
    expect(sort(wsReceived)).toEqual(sort(expected));
    expect(received.every((r) => r.simulated)).toBe(true);
    expect(sub.status.config?.seed).toBe(7);
    expect(sub.status.invalid).toBe(0);
    await pubClient.endAsync();
    await sub.stop();
    await wsSub.stop();
  }, 120_000);

  it("rejects spoofed topics, non-simulated payloads, oversize and malformed messages", () => {
    const ok = { s: "dr-01.vibration", t: 1, v: 2400, q: "good", simulated: true, seq: 0 };
    const enc = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));
    expect(decodeMessage("sim-x", readingTopic("sim-x", "dr-01.vibration"), enc(ok)).kind).toBe(
      "reading",
    );
    expect(decodeMessage("sim-x", readingTopic("sim-x", "dr-02.vibration"), enc(ok))).toMatchObject(
      { kind: "invalid", detail: "topic does not match stream" },
    );
    expect(
      decodeMessage(
        "sim-x",
        readingTopic("sim-x", "dr-01.vibration"),
        enc({ ...ok, simulated: false }),
      ).kind,
    ).toBe("invalid");
    expect(
      decodeMessage("sim-x", readingTopic("sim-x", "dr-01.vibration"), enc({ ...ok, v: 1.5 })).kind,
    ).toBe("invalid");
    expect(
      decodeMessage("sim-x", readingTopic("sim-x", "dr-01.vibration"), new Uint8Array(5000)).kind,
    ).toBe("invalid");
    expect(
      decodeMessage(
        "sim-x",
        readingTopic("sim-x", "dr-01.vibration"),
        new TextEncoder().encode("{"),
      ).kind,
    ).toBe("invalid");
  });

  it("the publisher follows the scenario schedule published on the control topic", async () => {
    const b = await broker();
    const url = `mqtt://127.0.0.1:${String(b.tcpPort)}`;
    const received: Reading[] = [];
    const sub = new MqttTelemetrySource(connectMqtt(url), config.simId, (batch) =>
      received.push(...batch),
    );
    await sub.start();
    await until(() => sub.status.state === "connected");
    // The twin publishes its ledger schedule: GW-02 disconnected from tick 0 for 1000 ticks.
    await sub.publishControl([
      {
        id: "s1",
        scenario: "disconnection",
        targetId: "gw-02",
        startTick: 0,
        durationTicks: 1000,
        cancelledAtTick: null,
      },
    ]);
    const pubClient = connectMqtt(url);
    await new Promise<void>((r) =>
      pubClient.once("connect", () => {
        r();
      }),
    );
    const handle = await runPublisher({
      client: pubClient,
      config,
      speed: 50,
      startTick: 0,
      ticks: 30,
      runs: [],
    });
    await handle.done;
    await until(() => received.length > 0);
    await new Promise((r) => setTimeout(r, 300));
    sub.flush();
    // Retained control arrives right after subscribing; allow the first ticks to precede it.
    const late = received.filter((r) => r.t >= config.epochMs + 10_000);
    expect(late.length).toBeGreaterThan(0);
    expect(late.some((r) => r.s === "env-04.temperature")).toBe(false);
    expect(late.some((r) => r.s === "env-01.temperature")).toBe(true);
    await pubClient.endAsync();
    await sub.stop();
  }, 120_000);

  it("the subscriber reconnects after the broker restarts (transport-level disconnection)", async () => {
    let b = await broker();
    const port = b.tcpPort;
    const received: Reading[] = [];
    const states: string[] = [];
    const sub = new MqttTelemetrySource(
      connectMqtt(`mqtt://127.0.0.1:${String(port)}`),
      config.simId,
      (batch) => received.push(...batch),
      {
        onStatus: (s) => states.push(s.state),
      },
    );
    await sub.start();
    await until(() => sub.status.state === "connected");
    await brokers.pop()?.close();
    await until(() => sub.status.state !== "connected");
    b = await broker(port, 0);
    await until(() => sub.status.state === "connected", 60_000);
    const pubClient = connectMqtt(`mqtt://127.0.0.1:${String(b.tcpPort)}`);
    await new Promise<void>((r) =>
      pubClient.once("connect", () => {
        r();
      }),
    );
    // Clean sessions: the subscriber must resubscribe on reconnect (MQTT.js resubscribes by default).
    const handle = await runPublisher({
      client: pubClient,
      config,
      speed: 100,
      startTick: 100,
      ticks: 5,
      runs: [],
      followControl: false,
    });
    await handle.done;
    await until(() => received.length > 0);
    expect(received[0]?.t).toBeGreaterThanOrEqual(config.epochMs + 100_000);
    expect(states).toContain("offline");
    await pubClient.endAsync();
    await sub.stop();
  }, 120_000);
});
