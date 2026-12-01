/**
 * Simulator publisher loop (Node). Generates SIMULATED readings for the demo twin and publishes them over
 * MQTT. Follows the scenario schedule published by twins on the retained control topic.
 */
import type { MqttClient } from "mqtt";
import { controlTopic, decodeMessage, MqttPublisher } from "../mqtt";
import { demoModel } from "../seed";
import { Simulator, type ScenarioRun, type SimConfig } from "../simulator";

export interface PublisherOptions {
  client: MqttClient;
  config: SimConfig;
  /** Ticks per period of wall time (1 = real time). */
  speed: number;
  startTick: number;
  /** Stop after this many ticks (null: run until stopped). */
  ticks: number | null;
  runs: ScenarioRun[];
  /** Follow schedules from the control topic. Default true. */
  followControl?: boolean;
  log?: (line: string) => void;
}

export interface PublisherHandle {
  readonly tick: number;
  readonly published: number;
  done: Promise<void>;
  stop(): void;
}

export async function runPublisher(o: PublisherOptions): Promise<PublisherHandle> {
  const sim = new Simulator(o.config, demoModel(), o.runs);
  const pub = new MqttPublisher(o.client, o.config.simId);
  let tick = o.startTick;
  let published = 0;
  let stopped = false;
  if (o.followControl !== false) {
    o.client.on("message", (topic, payload) => {
      if (topic !== controlTopic(o.config.simId)) return;
      const d = decodeMessage(o.config.simId, topic, payload);
      if (d.kind === "control") {
        sim.setRuns([...o.runs, ...d.runs]);
        o.log?.(`control: ${String(d.runs.length)} scheduled scenario(s)`);
      }
    });
    await o.client.subscribeAsync(controlTopic(o.config.simId), { qos: 1 });
  }
  await pub.publishConfig(o.config, tick, o.speed);
  const intervalMs = Math.max(10, Math.round(o.config.periodMs / o.speed));
  let resolveDone: () => void = () => undefined;
  const done = new Promise<void>((r) => (resolveDone = r));
  const step = async () => {
    if (stopped) return;
    try {
      const readings = sim.sampleTick(tick);
      await pub.publishReadings(readings);
      published += readings.length;
      tick++;
      if (tick % 30 === 0) await pub.publishConfig(o.config, tick, o.speed);
    } catch (e) {
      // Broker unreachable: MQTT.js queues and reconnects; keep the clock moving.
      o.log?.(
        `publish failed at tick ${String(tick)}: ${e instanceof Error ? e.message : String(e)}`,
      );
      tick++;
    }
    if (o.ticks !== null && tick - o.startTick >= o.ticks) {
      stopped = true;
      resolveDone();
      return;
    }
    setTimeout(() => void step(), intervalMs);
  };
  void step();
  return {
    get tick() {
      return tick;
    },
    get published() {
      return published;
    },
    done,
    stop() {
      stopped = true;
      resolveDone();
    },
  };
}
