"use client";

import { useRef, useState } from "react";
import {
  Reconnector,
  TRANSPORTS,
  answerOffer,
  createOffer,
  dialWebSocket,
  exportBundle,
  importBundle,
  newKeyCode,
  openBundle,
  parseKeyCode,
  qrFrames,
  type Link,
} from "@ghostrelay/relaynet/browser";
import { AnimatedQr, QrCanvas, QrReceiver } from "@/components/field/qr";
import { Requirements } from "@/components/field/dashboard";
import { Button, Card, ErrorText, Field, Notice, Select } from "@/components/ui";
import type { Runtime } from "@/lib/field/runtime";

function useRunner() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return { error, busy, run };
}

function download(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(
    new Blob([bytes as BlobPart], { type: "application/octet-stream" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function WebSocketPanel({ rt }: { rt: Runtime }) {
  const [url, setUrl] = useState("ws://127.0.0.1:8787/relaynet");
  const [mode, setMode] = useState<"websocket-edge" | "websocket-cloud">("websocket-edge");
  const [connector, setConnector] = useState<Reconnector | null>(null);
  const [attempts, setAttempts] = useState(0);
  const info = TRANSPORTS[mode];
  return (
    <Card title={info.label} actions={<Requirements info={info} />}>
      <div className="flex flex-col gap-3">
        <p className="text-xs text-muted">{info.notes}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Field
              label="Node URL"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              data-testid="ws-url"
            />
          </div>
          <Select
            label="Kind"
            value={mode}
            onChange={(e) => setMode(e.target.value as typeof mode)}
          >
            <option value="websocket-edge">Edge node (LAN)</option>
            <option value="websocket-cloud">Cloud relay (internet)</option>
          </Select>
        </div>
        {connector ? (
          <div className="flex items-center gap-3">
            <Button
              variant="secondary"
              onClick={() => {
                connector.stop();
                for (const s of rt.node.sessions())
                  if (s.transport.kind === mode) s.close("user disconnected");
                setConnector(null);
              }}
            >
              Stop
            </Button>
            <span className="text-xs text-muted">
              Keeps reconnecting with backoff · attempts {attempts}
            </span>
          </div>
        ) : (
          <Button
            disabled={!/^wss?:\/\//.test(url)}
            onClick={() => {
              const r = new Reconnector(
                () => dialWebSocket(url),
                (link: Link) => rt.node.attach(link, "I", info),
                { onAttempt: (a) => setAttempts(a) },
              );
              r.start();
              setConnector(r);
            }}
          >
            Connect
          </Button>
        )}
      </div>
    </Card>
  );
}

export function WebRtcPanel({ rt }: { rt: Runtime }) {
  const { error, busy, run } = useRunner();
  const [offer, setOffer] = useState<Awaited<ReturnType<typeof createOffer>> | null>(null);
  const [answerCode, setAnswerCode] = useState<string | null>(null);
  const [incoming, setIncoming] = useState("");
  const [reply, setReply] = useState("");
  const info = TRANSPORTS.webrtc;
  return (
    <Card title={info.label} actions={<Requirements info={info} />}>
      <div className="flex flex-col gap-3">
        <p className="text-xs text-muted">{info.notes}</p>
        <ErrorText message={error} />
        <div className="grid gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-2 rounded-md border border-border p-3">
            <h3 className="text-sm font-medium">1. Invite a nearby device</h3>
            <Button
              disabled={busy}
              onClick={() => void run(async () => setOffer(await createOffer()))}
            >
              Create offer code
            </Button>
            {offer && (
              <>
                <code className="max-h-24 overflow-auto break-all text-xs" data-testid="rtc-offer">
                  {offer.code}
                </code>
                <QrCanvas text={offer.code} size={220} />
                <label className="flex flex-col gap-1 text-sm">
                  <span>Their answer code</span>
                  <textarea
                    className="min-h-16 rounded-md border border-border bg-background p-2 font-mono text-xs"
                    value={reply}
                    onChange={(e) => setReply(e.target.value)}
                    data-testid="rtc-answer-input"
                  />
                </label>
                <Button
                  disabled={busy || !reply.trim()}
                  onClick={() =>
                    void run(async () => {
                      const link = await offer.accept(reply);
                      rt.node.attach(link, "I", info);
                      setOffer(null);
                      setReply("");
                    })
                  }
                >
                  Connect
                </Button>
              </>
            )}
          </div>
          <div className="flex flex-col gap-2 rounded-md border border-border p-3">
            <h3 className="text-sm font-medium">2. Or answer an offer</h3>
            <label className="flex flex-col gap-1 text-sm">
              <span>Offer code</span>
              <textarea
                className="min-h-16 rounded-md border border-border bg-background p-2 font-mono text-xs"
                value={incoming}
                onChange={(e) => setIncoming(e.target.value)}
                data-testid="rtc-offer-input"
              />
            </label>
            <Button
              disabled={busy || !incoming.trim()}
              onClick={() =>
                void run(async () => {
                  const r = await answerOffer(incoming);
                  setAnswerCode(r.code);
                  void r.link.then(
                    (link) => {
                      rt.node.attach(link, "R", info);
                      setAnswerCode(null);
                      setIncoming("");
                    },
                    () => setAnswerCode(null),
                  );
                })
              }
            >
              Create answer code
            </Button>
            {answerCode && (
              <>
                <code className="max-h-24 overflow-auto break-all text-xs" data-testid="rtc-answer">
                  {answerCode}
                </code>
                <QrCanvas text={answerCode} size={220} />
                <p className="text-xs text-muted">Waiting for the other device to connect…</p>
              </>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}

export function BundlePanel({ rt }: { rt: Runtime }) {
  const { error, busy, run } = useRunner();
  const [exported, setExported] = useState<{
    key: string;
    frames: string[];
    events: number;
  } | null>(null);
  const [keyInput, setKeyInput] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const received = useRef<Uint8Array | null>(null);
  const [haveData, setHaveData] = useState<string | null>(null);
  const report = (
    id: string,
    kind: "bundle" | "qr",
    direction: "export" | "import",
    state: "running" | "done" | "failed",
    done: number,
    total: number,
    detail: string,
  ) =>
    rt.node.reportTransfer({
      id,
      kind,
      direction,
      state,
      done,
      total,
      detail,
      startedAt: Date.now(),
    });

  async function make(): Promise<{ bytes: Uint8Array; key: string; events: number }> {
    const key = newKeyCode();
    const { bytes, events } = await exportBundle({
      kernel: rt.kernel,
      signer: rt.signer,
      actor: rt.meta.actor,
      workspaceId: rt.meta.ws,
      anchors: rt.meta.anchors,
      key: parseKeyCode(key),
    });
    return { bytes, key, events };
  }

  async function importBytes(bytes: Uint8Array, kind: "bundle" | "qr") {
    const id = `${kind}-in-${String(Date.now())}`;
    report(id, kind, "import", "running", 0, 1, "decrypting");
    try {
      const body = await openBundle(bytes, parseKeyCode(keyInput));
      const r = await importBundle(rt.kernel, body, rt.meta.ws);
      const msg = `Imported ${String(r.accepted)} new events (${String(r.duplicate)} already known, ${String(r.pending)} waiting, ${String(r.quarantined)} rejected) from ${body.from.actor}.`;
      report(id, kind, "import", "done", body.events.length, body.events.length, msg);
      setResult(msg);
      received.current = null;
      setHaveData(null);
    } catch (e) {
      report(id, kind, "import", "failed", 0, 1, (e as Error).message);
      throw e;
    }
  }

  return (
    <Card
      title="Bundles and QR"
      actions={
        <span className="flex gap-2">
          <Requirements info={TRANSPORTS.bundle} />
          <Requirements info={TRANSPORTS.qr} />
        </span>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-xs text-muted">{TRANSPORTS.bundle.notes}</p>
        <ErrorText message={error} />
        {result && (
          <p className="text-sm text-ok" data-testid="import-result">
            {result}
          </p>
        )}
        <div className="grid gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-2 rounded-md border border-border p-3">
            <h3 className="text-sm font-medium">Send</h3>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const b = await make();
                    download(b.bytes, `${rt.meta.ws}.grbundle`);
                    report(
                      `bundle-out-${String(Date.now())}`,
                      "bundle",
                      "export",
                      "done",
                      b.events,
                      b.events,
                      `${String(b.events)} events, ${String(b.bytes.length)} bytes`,
                    );
                    setExported({ key: b.key, frames: [], events: b.events });
                  })
                }
              >
                Export bundle file
              </Button>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const b = await make();
                    const frames = qrFrames(b.bytes);
                    report(
                      `qr-out-${String(Date.now())}`,
                      "qr",
                      "export",
                      "done",
                      frames.length,
                      frames.length,
                      `${String(b.events)} events in ${String(frames.length)} QR frames`,
                    );
                    setExported({ key: b.key, frames, events: b.events });
                  })
                }
              >
                Show as QR
              </Button>
            </div>
            {exported && (
              <div className="flex flex-col gap-2">
                <p className="text-sm">
                  Key code (share separately):{" "}
                  <code className="break-all text-xs" data-testid="bundle-key">
                    {exported.key}
                  </code>
                </p>
                {exported.frames.length > 0 && <AnimatedQr frames={exported.frames} />}
              </div>
            )}
          </div>
          <div className="flex flex-col gap-2 rounded-md border border-border p-3">
            <h3 className="text-sm font-medium">Receive</h3>
            <Field
              label="Key code or passphrase"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              data-testid="bundle-key-input"
            />
            <label className="flex min-h-10 cursor-pointer items-center rounded-md border border-border px-3 text-sm hover:bg-border/40">
              Choose bundle file
              <input
                type="file"
                className="sr-only"
                data-testid="bundle-file"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f)
                    void f.arrayBuffer().then((buf) => {
                      received.current = new Uint8Array(buf);
                      setHaveData(`file ${f.name} (${String(f.size)} bytes)`);
                    });
                }}
              />
            </label>
            <QrReceiver
              onComplete={(bytes) => {
                received.current = bytes;
                setHaveData(`QR transfer (${String(bytes.length)} bytes)`);
              }}
            />
            {haveData && <p className="text-xs text-muted">Ready: {haveData}</p>}
            <Button
              disabled={busy || !haveData || !keyInput.trim()}
              onClick={() =>
                void run(() =>
                  importBytes(
                    received.current ?? new Uint8Array(0),
                    haveData?.startsWith("QR") ? "qr" : "bundle",
                  ),
                )
              }
            >
              Import
            </Button>
            <Notice>
              Every event is verified and authorized again on import. Corrupted, truncated or
              modified bundles are rejected as a whole.
            </Notice>
          </div>
        </div>
      </div>
    </Card>
  );
}
