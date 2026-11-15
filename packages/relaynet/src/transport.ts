/** Transport-independent message link and transport descriptors (ADR 0022 §2). */

export interface Link {
  send(bytes: Uint8Array): void;
  /** Bytes the transport still buffers (backpressure signal); 0 if unknown. */
  bufferedAmount(): number;
  close(reason?: string): void;
  onMessage: ((bytes: Uint8Array) => void) | null;
  onClose: ((reason: string) => void) | null;
}

export type TransportKind =
  "websocket-cloud" | "websocket-edge" | "webrtc" | "qr" | "bundle" | "loopback";

export interface TransportInfo {
  kind: TransportKind;
  label: string;
  requiresInternet: boolean;
  requiresLan: boolean;
  requiresManualPairing: boolean;
  optical: boolean;
  discovery: "none" | "udp-beacon" | "configured";
  /** True for live sessions; false for store-and-carry media (QR, bundle files). */
  live: boolean;
  notes: string;
}

export const TRANSPORTS: Readonly<Record<TransportKind, TransportInfo>> = {
  "websocket-cloud": {
    kind: "websocket-cloud",
    label: "Cloud relay (WebSocket)",
    requiresInternet: true,
    requiresLan: false,
    requiresManualPairing: false,
    optical: false,
    discovery: "configured",
    live: true,
    notes:
      "Needs internet and a reachable relay URL (use wss:// behind TLS). Frames are end-to-end sealed; the relay only forwards signed events to members.",
  },
  "websocket-edge": {
    kind: "websocket-edge",
    label: "Edge node (WebSocket on LAN)",
    requiresInternet: false,
    requiresLan: true,
    requiresManualPairing: false,
    optical: false,
    discovery: "udp-beacon",
    live: true,
    notes:
      "Needs the same LAN (or the same machine). Edge nodes find each other by UDP beacon; browsers enter the URL or scan it.",
  },
  webrtc: {
    kind: "webrtc",
    label: "Direct peer (WebRTC data channel)",
    requiresInternet: false,
    requiresLan: true,
    requiresManualPairing: true,
    optical: false,
    discovery: "none",
    live: true,
    notes:
      "No STUN/TURN: works on the same machine or LAN. Pair by exchanging an offer and an answer code (text or QR).",
  },
  qr: {
    kind: "qr",
    label: "QR codes (single or animated)",
    requiresInternet: false,
    requiresLan: false,
    requiresManualPairing: true,
    optical: true,
    discovery: "none",
    live: false,
    notes:
      "Optical, one direction per transfer. Carries an encrypted bundle; share the key code separately.",
  },
  bundle: {
    kind: "bundle",
    label: "Encrypted workspace bundle (file)",
    requiresInternet: false,
    requiresLan: false,
    requiresManualPairing: true,
    optical: false,
    discovery: "none",
    live: false,
    notes:
      "USB stick, email, any file channel. Encrypted and signed; the key code or passphrase travels separately.",
  },
  loopback: {
    kind: "loopback",
    label: "In-memory loopback (tests)",
    requiresInternet: false,
    requiresLan: false,
    requiresManualPairing: false,
    optical: false,
    discovery: "none",
    live: true,
    notes: "Test transport with fault injection.",
  },
};

/** Reconnect with exponential backoff and jitter (relaynet R6.2). */
export class Reconnector {
  private attempt = 0;
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly dial: () => Promise<Link>,
    private readonly onLink: (link: Link) => void,
    private readonly options: {
      baseMs?: number;
      maxMs?: number;
      random?: () => number;
      onAttempt?: (attempt: number, delayMs: number) => void;
    } = {},
  ) {}

  start(): void {
    this.stopped = false;
    void this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    try {
      const link = await this.dial();
      this.attempt = 0;
      // Attach first (the session installs its own close handler), then chain the reconnect after it.
      this.onLink(link);
      const previous = link.onClose;
      let fired = false;
      link.onClose = (reason) => {
        previous?.(reason);
        if (fired) return;
        fired = true;
        this.schedule();
      };
    } catch {
      this.schedule();
    }
  }

  private schedule(): void {
    if (this.stopped) return;
    const base = this.options.baseMs ?? 500;
    const max = this.options.maxMs ?? 30_000;
    const exp = Math.min(max, base * 2 ** this.attempt);
    const delay = Math.round(exp * (0.5 + (this.options.random ?? Math.random)()));
    this.attempt++;
    this.options.onAttempt?.(this.attempt, delay);
    this.timer = setTimeout(() => void this.connect(), delay);
  }
}
