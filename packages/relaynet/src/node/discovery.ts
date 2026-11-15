/**
 * LAN discovery for Node edge nodes: UDP multicast beacons (239.255.42.99:41999). Beacons are unauthenticated
 * hints only; every session still runs the full authenticated handshake. Browsers cannot send or receive UDP,
 * so they use a configured URL or scan it from a QR code.
 */
import { createSocket, type Socket } from "node:dgram";

export const BEACON_GROUP = "239.255.42.99";
export const BEACON_PORT = 41_999;

export interface Beacon {
  ws: string;
  dev: string;
  url: string;
  seen: number;
}

export class Discovery {
  private socket: Socket | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  readonly peers = new Map<string, Beacon>();
  error: string | null = null;

  constructor(
    private readonly self: { ws: string; dev: string; url: string },
    private readonly onPeer: (b: Beacon) => void,
    private readonly options: { port?: number; group?: string; intervalMs?: number } = {},
  ) {}

  start(): Promise<void> {
    const port = this.options.port ?? BEACON_PORT;
    const group = this.options.group ?? BEACON_GROUP;
    return new Promise((resolve) => {
      const socket = createSocket({ type: "udp4", reuseAddr: true });
      this.socket = socket;
      socket.on("error", (e) => {
        this.error = e.message;
        resolve();
      });
      socket.on("message", (msg) => {
        if (msg.length > 1024) return;
        try {
          const b = JSON.parse(msg.toString("utf8")) as {
            t?: unknown;
            ws?: unknown;
            dev?: unknown;
            url?: unknown;
          };
          if (
            b.t !== "GRBEACON1" ||
            b.ws !== this.self.ws ||
            typeof b.dev !== "string" ||
            typeof b.url !== "string" ||
            b.dev === this.self.dev
          )
            return;
          if (!/^wss?:\/\/[^\s]{1,200}$/.test(b.url) || !/^[A-Za-z0-9_-]{43}$/.test(b.dev)) return;
          const isNew = !this.peers.has(b.dev);
          const beacon = { ws: b.ws, dev: b.dev, url: b.url, seen: Date.now() };
          this.peers.set(b.dev, beacon);
          if (isNew) this.onPeer(beacon);
        } catch {
          // not a beacon
        }
      });
      socket.bind(port, () => {
        try {
          socket.addMembership(group);
          socket.setMulticastLoopback(true);
        } catch (e) {
          this.error = (e as Error).message;
        }
        const send = () => {
          const msg = Buffer.from(JSON.stringify({ t: "GRBEACON1", ...this.self }));
          socket.send(msg, port, group);
        };
        send();
        this.timer = setInterval(send, this.options.intervalMs ?? 5000);
        resolve();
      });
    });
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.socket?.close();
    this.socket = null;
  }
}
