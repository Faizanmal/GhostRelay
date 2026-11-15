"use client";

import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { QrAssembler, decodeQrPixels, type AssemblyProgress } from "@ghostrelay/relaynet/browser";
import { Button } from "@/components/ui";

export function QrCanvas({
  text,
  size = 260,
  testId,
}: {
  text: string;
  size?: number;
  testId?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current)
      void QRCode.toCanvas(ref.current, text, {
        errorCorrectionLevel: "M",
        width: size,
        margin: 4,
      });
  }, [text, size]);
  return (
    <canvas
      ref={ref}
      width={size}
      height={size}
      className="max-w-full rounded bg-white"
      data-testid={testId}
      aria-label="QR code"
    />
  );
}

/** Animated multi-frame QR. `paused` + manual stepping allows capture on slow cameras (and tests). */
export function AnimatedQr({ frames }: { frames: string[] }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused || frames.length < 2) return undefined;
    const t = setInterval(() => setIndex((i) => (i + 1) % frames.length), 450);
    return () => clearInterval(t);
  }, [paused, frames.length]);
  const frame = frames[index] ?? "";
  return (
    <div className="flex flex-col items-center gap-2">
      <QrCanvas text={frame} size={480} testId="qr-frame" />
      <p className="text-xs text-muted" data-testid="qr-frame-index">
        Frame {index + 1} of {frames.length}
      </p>
      <div className="flex gap-2">
        <Button variant="secondary" onClick={() => setPaused((p) => !p)}>
          {paused ? "Play" : "Pause"}
        </Button>
        <Button variant="secondary" onClick={() => setIndex((i) => (i + 1) % frames.length)}>
          Next frame
        </Button>
      </div>
    </div>
  );
}

export async function decodeImage(file: Blob): Promise<string | null> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(bitmap, 0, 0);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return decodeQrPixels(img.data, img.width, img.height);
}

/** Receive QR frames from the camera (getUserMedia + jsQR) or from photos/screenshots. */
export function QrReceiver({ onComplete }: { onComplete: (bytes: Uint8Array) => void }) {
  const assembler = useRef(new QrAssembler());
  const [progress, setProgress] = useState<AssemblyProgress>(assembler.current.progress());
  const [camera, setCamera] = useState<"off" | "on" | "unavailable">("off");
  const [error, setError] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);

  function push(text: string | null) {
    if (!text) return;
    const r = assembler.current.push(text);
    setProgress(assembler.current.progress());
    if (r === "complete") {
      try {
        onComplete(assembler.current.result());
        stop();
      } catch (e) {
        setError((e as Error).message);
      }
    }
  }

  function stop() {
    for (const t of stream.current?.getTracks() ?? []) t.stop();
    stream.current = null;
    setCamera((c) => (c === "unavailable" ? c : "off"));
  }

  async function start() {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamera("unavailable");
      return;
    }
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      const v = video.current;
      if (!v) return;
      v.srcObject = stream.current;
      await v.play();
      setCamera("on");
      const canvas = document.createElement("canvas");
      const tick = () => {
        if (!stream.current || !v.videoWidth) {
          if (stream.current) requestAnimationFrame(tick);
          return;
        }
        canvas.width = v.videoWidth;
        canvas.height = v.videoHeight;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(v, 0, 0);
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          push(decodeQrPixels(img.data, img.width, img.height));
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    } catch (e) {
      setCamera("unavailable");
      setError(`Camera unavailable: ${(e as Error).message}`);
    }
  }

  useEffect(() => () => stop(), []);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {camera !== "on" ? (
          <Button variant="secondary" onClick={() => void start()}>
            Scan with camera
          </Button>
        ) : (
          <Button variant="secondary" onClick={stop}>
            Stop camera
          </Button>
        )}
        <label className="flex min-h-10 cursor-pointer items-center rounded-md border border-border px-3 text-sm hover:bg-border/40">
          Decode photos or screenshots
          <input
            type="file"
            accept="image/*"
            multiple
            className="sr-only"
            data-testid="qr-images"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              void (async () => {
                for (const f of files) push(await decodeImage(f));
              })();
            }}
          />
        </label>
      </div>
      <video
        ref={video}
        className={camera === "on" ? "max-h-64 rounded" : "hidden"}
        muted
        playsInline
      />
      <p className="text-sm" data-testid="qr-progress">
        {progress.total
          ? `Received ${String(progress.received)} of ${String(progress.total)} frames`
          : "No frames yet"}
        {progress.malformed ? ` · ${String(progress.malformed)} unreadable` : ""}
        {progress.total && progress.missing.length
          ? ` · missing ${progress.missing
              .slice(0, 8)
              .map((i) => i + 1)
              .join(", ")}`
          : ""}
      </p>
      {camera === "unavailable" && (
        <p className="text-xs text-warn">
          No camera access in this browser; use photos or screenshots of the frames.
        </p>
      )}
      {error && <p className="text-sm text-bad">{error}</p>}
    </div>
  );
}
