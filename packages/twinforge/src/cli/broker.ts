/* eslint-disable no-console -- command-line tool */
/**
 * `pnpm --filter @ghostrelay/twinforge broker [--tcp 1883] [--ws 8883]`
 * Development MQTT broker on 127.0.0.1 (no authentication). See src/node/broker.ts.
 */
import { parseArgs } from "node:util";
import { startDevBroker } from "../node/broker";

const { values } = parseArgs({
  options: { tcp: { type: "string", default: "1883" }, ws: { type: "string", default: "8883" } },
});
const broker = await startDevBroker({ tcpPort: Number(values.tcp), wsPort: Number(values.ws) });
console.log(`GhostRelay development MQTT broker (no auth, loopback only)`);
console.log(`  mqtt://${broker.host}:${String(broker.tcpPort)}`);
console.log(`  ws://${broker.host}:${String(broker.wsPort)}/mqtt`);
const shutdown = () => {
  void broker.close().then(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
