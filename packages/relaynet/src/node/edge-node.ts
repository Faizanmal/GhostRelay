/**
 * Edge / cloud relay node (Node). A full replica: kernel on a durable log, WebSocket server for browsers and
 * other nodes, outbound connections with reconnect, optional LAN discovery and a /status endpoint.
 * The same program is the "cloud relay" when deployed on the internet behind TLS (wss://).
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { WebSocketServer, type WebSocket as WsSocket } from "ws";
import { Kernel, softwareSigner, type Signer } from "@ghostrelay/kernel/core";
import { limits as makeLimits, type Limits } from "../limits";
import { SyncNode, type CursorStore, type PeerRecord } from "../node";
import { Reconnector, TRANSPORTS, type Link, type TransportKind } from "../transport";
import { dialWebSocket } from "../transports/websocket";
import { Discovery } from "./discovery";
import { FilePersistence } from "./file-persistence";
import { FileBlobStore } from "./file-blob-store";
import { blobSync } from "../blobs";

export interface EdgeNodeOptions {
  dataDir: string;
  workspaceId: string;
  anchors: Record<string, string>;
  host?: string;
  port?: number;
  label?: string;
  mode?: "edge" | "cloud";
  peers?: string[];
  discovery?: boolean;
  limits?: Partial<Limits>;
}

export interface EdgeNode {
  url: string;
  deviceId: string;
  actor: string;
  kernel: Kernel;
  node: SyncNode;
  discovery: Discovery | null;
  close(): Promise<void>;
}

class FileCursorStore implements CursorStore {
  constructor(private readonly path: string) {}
  load(): Promise<Record<string, PeerRecord>> {
    try {
      return Promise.resolve(
        existsSync(this.path)
          ? (JSON.parse(readFileSync(this.path, "utf8")) as Record<string, PeerRecord>)
          : {},
      );
    } catch {
      return Promise.resolve({});
    }
  }
  async save(record: PeerRecord): Promise<void> {
    const all = await this.load();
    all[record.dev] = record;
    writeFileSync(this.path, JSON.stringify(all));
  }
}

/** Device key: a 32-byte Ed25519 seed in `<dataDir>/device.key`, created on first start, owner-only permissions. */
function loadSigner(dataDir: string): Signer {
  const path = join(dataDir, "device.key");
  if (!existsSync(path)) {
    writeFileSync(path, randomBytes(32).toString("base64url"), { mode: 0o600 });
    try {
      chmodSync(path, 0o600);
    } catch {
      // Windows: ACLs govern access; documented in the edge node README section.
    }
  }
  const seed = Buffer.from(readFileSync(path, "utf8").trim(), "base64url");
  return softwareSigner(new Uint8Array(seed));
}

function wsLink(socket: WsSocket): Link {
  const link: Link = {
    onMessage: null,
    onClose: null,
    send: (bytes) => {
      socket.send(bytes);
    },
    bufferedAmount: () => socket.bufferedAmount,
    close: (reason) => {
      socket.close(1000, (reason ?? "").slice(0, 120));
    },
  };
  socket.on("message", (data: Buffer, isBinary: boolean) => {
    link.onMessage?.(isBinary ? new Uint8Array(data) : new TextEncoder().encode(data.toString()));
  });
  socket.on("close", (code: number) => link.onClose?.(`websocket closed (${String(code)})`));
  socket.on("error", () => link.onClose?.("websocket error"));
  return link;
}

export async function startEdgeNode(o: EdgeNodeOptions): Promise<EdgeNode> {
  mkdirSync(o.dataDir, { recursive: true });
  const signer = loadSigner(o.dataDir);
  const actor = `edge-${o.label ?? signer.deviceId.slice(0, 8)}`.replace(/[^A-Za-z0-9_.:-]/g, "-");
  const persistence = new FilePersistence(join(o.dataDir, "ledger.jsonl"));
  const kernel = await Kernel.open({
    workspaceId: o.workspaceId,
    persistence,
    anchors: o.anchors,
    signer,
    actor,
    verifyOnOpen: 1000,
  });
  const lim = makeLimits(o.limits);
  const node = await SyncNode.create({
    kernel,
    signer,
    actor,
    workspaceId: o.workspaceId,
    cursors: new FileCursorStore(join(o.dataDir, "cursors.json")),
    limits: lim,
    // Store-and-forward of evidence files: the edge node fetches every referenced file and serves it on.
    blobs: blobSync(kernel, new FileBlobStore(join(o.dataDir, "blobs"))),
  });
  const kind: TransportKind = o.mode === "cloud" ? "websocket-cloud" : "websocket-edge";

  const http: Server = createServer((req, res) => {
    if (req.url === "/status") {
      res.writeHead(200, {
        "content-type": "application/json",
        "access-control-allow-origin": "*",
        "cache-control": "no-store",
      });
      res.end(
        JSON.stringify({
          deviceId: signer.deviceId,
          actor,
          workspaceId: o.workspaceId,
          mode: kind,
          ...node.status(),
        }),
      );
      return;
    }
    res.writeHead(404).end();
  });
  const wss = new WebSocketServer({
    server: http,
    path: "/relaynet",
    maxPayload: lim.maxFrameBytes,
  });
  wss.on("connection", (socket) => {
    node.attach(wsLink(socket), "R", TRANSPORTS[kind]);
  });
  await new Promise<void>((resolve) => http.listen(o.port ?? 8787, o.host ?? "127.0.0.1", resolve));
  const address = http.address();
  const port = typeof address === "object" && address ? address.port : (o.port ?? 8787);
  const url = `ws://${o.host === "0.0.0.0" ? "127.0.0.1" : (o.host ?? "127.0.0.1")}:${String(port)}/relaynet`;

  const dialers: Reconnector[] = [];
  const dial = (target: string) => {
    const r = new Reconnector(
      () => dialWebSocket(target),
      (link) => {
        node.attach(link, "I", TRANSPORTS[kind]);
      },
    );
    dialers.push(r);
    r.start();
  };
  for (const peer of o.peers ?? []) dial(peer);

  let discovery: Discovery | null = null;
  if (o.discovery) {
    discovery = new Discovery({ ws: o.workspaceId, dev: signer.deviceId, url }, (beacon) => {
      // Exactly one side dials, so two nodes never hold duplicate sessions.
      if (signer.deviceId < beacon.dev) dial(beacon.url);
    });
    await discovery.start();
  }

  return {
    url,
    deviceId: signer.deviceId,
    actor,
    kernel,
    node,
    discovery,
    close: async () => {
      discovery?.stop();
      for (const d of dialers) d.stop();
      node.close();
      for (const c of wss.clients) c.terminate();
      await new Promise<void>((resolve) => {
        wss.close(() => {
          resolve();
        });
      });
      await new Promise<void>((resolve) => {
        http.close(() => {
          resolve();
        });
      });
      await kernel.close();
    },
  };
}
