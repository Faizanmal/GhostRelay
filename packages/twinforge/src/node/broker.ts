/**
 * Development MQTT broker (aedes) for the simulator: TCP and WebSocket, bound to loopback by default, no
 * authentication. DEVELOPMENT ONLY: production deployments use the Compose Mosquitto service, which requires
 * a password (infra/mosquitto). Refuses non-loopback hosts unless explicitly allowed.
 */
import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { createServer as createTcpServer, type Server as TcpServer, type Socket } from "node:net";
import { Duplex } from "node:stream";
import { Aedes } from "aedes";
import { WebSocketServer, type WebSocket } from "ws";

export interface DevBroker {
  tcpPort: number;
  wsPort: number;
  host: string;
  close(): Promise<void>;
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

/**
 * WebSocket → byte stream for aedes, merging the frames received in one event-loop turn into one chunk.
 * Measured 2026-11-15: MQTT.js sends a CONNECT as nine WebSocket frames (1–15 bytes); with `ws`'s
 * createWebSocketStream, aedes 1.2.0 consumed one chunk per 'readable' event and never answered CONNACK.
 * TCP is unaffected because the kernel coalesces the writes.
 */
function coalescingStream(socket: WebSocket): Duplex {
  let pending: Buffer[] = [];
  let scheduled = false;
  const duplex = new Duplex({
    read() {
      if (socket.isPaused) socket.resume();
    },
    write(chunk: Buffer, _encoding, callback) {
      socket.send(chunk, { binary: true }, callback);
    },
    final(callback) {
      socket.close();
      callback();
    },
    destroy(error, callback) {
      socket.terminate();
      callback(error);
    },
  });
  socket.on("message", (data: Buffer | ArrayBuffer | Buffer[]) => {
    pending.push(
      Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data),
    );
    if (scheduled) return;
    scheduled = true;
    setImmediate(flush);
  });
  let ended = false;
  const flush = () => {
    scheduled = false;
    if (ended || !pending.length) return;
    const chunk = Buffer.concat(pending);
    pending = [];
    if (!duplex.push(chunk)) socket.pause();
  };
  socket.on("close", () => {
    flush();
    ended = true;
    duplex.push(null);
  });
  socket.on("error", (e) => duplex.destroy(e));
  return duplex;
}

export async function startDevBroker(
  options: { host?: string; tcpPort?: number; wsPort?: number; allowRemote?: boolean } = {},
): Promise<DevBroker> {
  const host = options.host ?? "127.0.0.1";
  if (!LOOPBACK.has(host) && options.allowRemote !== true)
    throw new Error(
      "the development broker has no authentication; bind it to loopback or pass allowRemote",
    );
  const aedes = await Aedes.createBroker();
  const sockets = new Set<Socket>();
  const tcp: TcpServer = createTcpServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    aedes.handle(socket);
  });
  const http: HttpServer = createHttpServer();
  const wss = new WebSocketServer({ server: http, path: "/mqtt" });
  wss.on("connection", (socket, req) => {
    aedes.handle(coalescingStream(socket), req);
  });
  const listen = (server: TcpServer | HttpServer, port: number) =>
    new Promise<number>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, host, () => {
        const addr = server.address();
        resolve(typeof addr === "object" && addr ? addr.port : port);
      });
    });
  const tcpPort = await listen(tcp, options.tcpPort ?? 1883);
  const wsPort = await listen(http, options.wsPort ?? 8883);
  return {
    tcpPort,
    wsPort,
    host,
    close: async () => {
      // Servers only finish closing once every connection is gone: stop accepting, then drop clients.
      const tcpClosed = new Promise<void>((r) =>
        tcp.close(() => {
          r();
        }),
      );
      const httpClosed = new Promise<void>((r) =>
        http.close(() => {
          r();
        }),
      );
      for (const c of wss.clients) c.terminate();
      for (const s of sockets) s.destroy();
      http.closeAllConnections();
      await new Promise<void>((r) => {
        wss.close(() => {
          r();
        });
      });
      await new Promise<void>((r) => {
        aedes.close(() => {
          r();
        });
      });
      await Promise.all([tcpClosed, httpClosed]);
    },
  };
}
