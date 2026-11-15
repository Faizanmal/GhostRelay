/**
 * WebSocket client link (browsers and Node >= 22, which both provide a global WebSocket).
 * Used for the cloud relay and LAN edge nodes; which one is a matter of deployment (see TRANSPORTS).
 */
import type { Link } from "../transport";

export function websocketLink(socket: WebSocket): Link {
  socket.binaryType = "arraybuffer";
  const link: Link = {
    onMessage: null,
    onClose: null,
    send(bytes) {
      if (socket.readyState !== WebSocket.OPEN) throw new Error("websocket not open");
      socket.send(bytes as Uint8Array<ArrayBuffer>);
    },
    bufferedAmount: () => socket.bufferedAmount,
    close(reason) {
      try {
        socket.close(1000, (reason ?? "").slice(0, 120));
      } catch {
        socket.close();
      }
    },
  };
  socket.addEventListener("message", (ev: MessageEvent) => {
    const data: unknown = ev.data;
    if (data instanceof ArrayBuffer) link.onMessage?.(new Uint8Array(data));
    else if (typeof data === "string") link.onMessage?.(new TextEncoder().encode(data));
  });
  socket.addEventListener("close", (ev: CloseEvent) => {
    link.onClose?.(`websocket closed (${String(ev.code)}${ev.reason ? ` ${ev.reason}` : ""})`);
  });
  return link;
}

/** Dial a WebSocket URL; resolves when open, rejects on error or timeout. */
export function dialWebSocket(url: string, timeoutMs = 10_000): Promise<Link> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error("websocket connect timeout"));
    }, timeoutMs);
    socket.addEventListener("open", () => {
      clearTimeout(timer);
      resolve(websocketLink(socket));
    });
    socket.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error(`cannot connect to ${url}`));
    });
  });
}
