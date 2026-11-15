/**
 * Edge node command line. Configuration through environment variables:
 *   GR_EDGE_WORKSPACE  workspace id (required)
 *   GR_EDGE_ANCHORS    trust anchors "deviceId=actor,deviceId=actor" (required)
 *   GR_EDGE_DATA       data directory (default ./.ghostrelay-edge)
 *   GR_EDGE_HOST       bind address (default 127.0.0.1; use 0.0.0.0 for the LAN)
 *   GR_EDGE_PORT       port (default 8787)
 *   GR_EDGE_PEERS      comma-separated ws:// URLs of other nodes to dial
 *   GR_EDGE_DISCOVERY  "1" to send/receive LAN UDP beacons
 *   GR_EDGE_MODE       "edge" (default) or "cloud" (label only; put wss:// TLS in front for the internet)
 */
import { startEdgeNode } from "./edge-node";

const env = process.env;
const workspaceId = env["GR_EDGE_WORKSPACE"];
const anchorsText = env["GR_EDGE_ANCHORS"];
if (!workspaceId || !anchorsText) {
  process.stderr.write("GR_EDGE_WORKSPACE and GR_EDGE_ANCHORS are required\n");
  process.exit(2);
}
const anchors = Object.fromEntries(
  anchorsText.split(",").map((pair) => pair.split("=") as [string, string]),
);
const node = await startEdgeNode({
  dataDir: env["GR_EDGE_DATA"] ?? ".ghostrelay-edge",
  workspaceId,
  anchors,
  host: env["GR_EDGE_HOST"] ?? "127.0.0.1",
  port: Number(env["GR_EDGE_PORT"] ?? 8787),
  peers: (env["GR_EDGE_PEERS"] ?? "").split(",").filter(Boolean),
  discovery: env["GR_EDGE_DISCOVERY"] === "1",
  mode: env["GR_EDGE_MODE"] === "cloud" ? "cloud" : "edge",
  label: env["GR_EDGE_LABEL"] ?? "edge",
});
process.stdout.write(
  `${JSON.stringify({ event: "edge_node_started", url: node.url, deviceId: node.deviceId, actor: node.actor, discovery: node.discovery?.error ?? (node.discovery ? "on" : "off") })}\n`,
);
const stop = () => {
  void node.close().then(() => process.exit(0));
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
