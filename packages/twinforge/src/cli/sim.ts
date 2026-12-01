/* eslint-disable no-console -- command-line tool */
/**
 * `pnpm --filter @ghostrelay/twinforge sim [options]`: publish SIMULATED telemetry for the demo warehouse.
 *
 *   --url mqtt://127.0.0.1:1883   broker (credentials from GR_MQTT_USERNAME / GR_MQTT_PASSWORD, never args)
 *   --sim sim-main                simulator id (topic segment)
 *   --seed 20261115               seed (must match the twin's ledger config to agree on history)
 *   --epoch <ms>                  epoch; default: now rounded down to the period
 *   --speed 1                     ticks per second of wall time
 *   --ticks <n>                   stop after n ticks
 *   --scenario name:target:start:duration   repeatable, e.g. degradation:dr-02:120:900
 */
import { parseArgs } from "node:util";
import { SCENARIOS, type ScenarioName } from "../events";
import { connectMqtt } from "../mqtt";
import { runPublisher } from "../node/publisher";
import { DEMO_SEED } from "../seed";
import type { ScenarioRun } from "../simulator";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "mqtt://127.0.0.1:1883" },
    sim: { type: "string", default: "sim-main" },
    seed: { type: "string", default: String(DEMO_SEED) },
    epoch: { type: "string" },
    period: { type: "string", default: "1000" },
    speed: { type: "string", default: "1" },
    ticks: { type: "string" },
    scenario: { type: "string", multiple: true, default: [] },
  },
});

const periodMs = Number(values.period);
const epochMs = values.epoch ? Number(values.epoch) : Math.floor(Date.now() / periodMs) * periodMs;
const runs: ScenarioRun[] = values.scenario.map((spec, i) => {
  const [scenario, targetId, start, duration] = spec.split(":");
  if (!scenario || !(SCENARIOS as readonly string[]).includes(scenario) || !targetId)
    throw new Error(`bad --scenario ${spec}; expected name:target:start:duration`);
  return {
    id: `cli-${String(i + 1)}`,
    scenario: scenario as ScenarioName,
    targetId,
    startTick: Number(start ?? 0),
    durationTicks: Number(duration ?? 600),
    cancelledAtTick: null,
  };
});

const username = process.env["GR_MQTT_USERNAME"];
const password = process.env["GR_MQTT_PASSWORD"];
const client = connectMqtt(values.url, {
  ...(username ? { username } : {}),
  ...(password ? { password } : {}),
});
client.on("error", (e) => {
  console.error(`mqtt: ${e.message}`);
});
await new Promise<void>((resolve) =>
  client.once("connect", () => {
    resolve();
  }),
);

const config = { simId: values.sim, seed: Number(values.seed), epochMs, periodMs };
const startTick = Math.max(0, Math.floor((Date.now() - epochMs) / periodMs));
console.log(`SIMULATED telemetry publisher. No real equipment is connected.`);
console.log(
  `  broker ${values.url}  sim ${config.simId}  seed ${String(config.seed)}  epoch ${String(epochMs)}`,
);
console.log(
  `  speed ${values.speed}x  start tick ${String(startTick)}  scenarios ${String(runs.length)}`,
);
const handle = await runPublisher({
  client,
  config,
  speed: Number(values.speed),
  startTick,
  ticks: values.ticks ? Number(values.ticks) : null,
  runs,
  log: (l) => {
    console.log(l);
  },
});
const timer = setInterval(() => {
  console.log(`tick ${String(handle.tick)}  published ${String(handle.published)}`);
}, 10_000);
const stop = () => {
  handle.stop();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
await handle.done;
clearInterval(timer);
await client.endAsync();
console.log(
  `stopped at tick ${String(handle.tick)}, ${String(handle.published)} readings published`,
);
