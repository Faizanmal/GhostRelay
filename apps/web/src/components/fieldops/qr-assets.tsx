"use client";

import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { decodeQrPixels } from "@ghostrelay/relaynet/browser";
import { assetQrPayload, parseAssetQr } from "@ghostrelay/fieldops";
import { decodeImage } from "@/components/field/qr";
import { Button } from "@/components/ui";

/** Printable asset label: QR code (GRASSET1|workspace|asset) with the asset name and id. */
export function AssetLabel({ ws, assetId, name }: { ws: string; assetId: string; name: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [href, setHref] = useState<string | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const qr = document.createElement("canvas");
    void QRCode.toCanvas(qr, assetQrPayload(ws, assetId), {
      errorCorrectionLevel: "M",
      width: 240,
      margin: 4,
    }).then(() => {
      canvas.width = 240;
      canvas.height = 300;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, 240, 300);
      ctx.drawImage(qr, 0, 0);
      ctx.fillStyle = "#000";
      ctx.textAlign = "center";
      ctx.font = "bold 15px sans-serif";
      ctx.fillText(name.slice(0, 28), 120, 262);
      ctx.font = "12px monospace";
      ctx.fillText(assetId.slice(0, 32), 120, 284);
      setHref(canvas.toDataURL("image/png"));
    });
  }, [ws, assetId, name]);
  return (
    <div className="flex flex-col items-start gap-2">
      <canvas
        ref={ref}
        width={240}
        height={300}
        className="rounded bg-white"
        aria-label={`QR label for ${name}`}
        data-testid="asset-label"
      />
      {href && (
        <a
          href={href}
          download={`label-${assetId}.png`}
          className="text-sm text-accent hover:underline"
        >
          Download label (PNG)
        </a>
      )}
    </div>
  );
}

/** Identify an asset by its QR label: live camera (where permitted) or a photo of the label. */
export function AssetScanner({ ws, onAsset }: { ws: string; onAsset: (assetId: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [camera, setCamera] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const handle = (text: string | null): boolean => {
    if (!text) return false;
    const r = parseAssetQr(text, ws);
    if (r.ok) {
      setMessage(null);
      stop();
      onAsset(r.assetId);
      return true;
    }
    setMessage(
      r.reason === "other-workspace"
        ? `This label belongs to another workspace (${r.workspaceId ?? "?"}).`
        : "This QR code is not a GhostRelay asset label.",
    );
    return false;
  };

  function stop() {
    for (const t of stream.current?.getTracks() ?? []) t.stop();
    stream.current = null;
    setCamera(false);
  }

  async function start() {
    setMessage(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setMessage("No camera access here; take a photo of the label instead.");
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
      setCamera(true);
      const canvas = document.createElement("canvas");
      const tick = () => {
        if (!stream.current) return;
        if (v.videoWidth) {
          canvas.width = v.videoWidth;
          canvas.height = v.videoHeight;
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(v, 0, 0);
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
            if (handle(decodeQrPixels(img.data, img.width, img.height))) return;
          }
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    } catch (e) {
      setMessage(`Camera unavailable: ${(e as Error).message}. Take a photo of the label instead.`);
    }
  }

  useEffect(() => () => stop(), []);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {camera ? (
          <Button variant="secondary" onClick={stop}>
            Stop camera
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => void start()}>
            Scan label with camera
          </Button>
        )}
        <label className="flex min-h-10 cursor-pointer items-center rounded-md border border-border px-3 text-sm hover:bg-border/40">
          Identify from photo
          <input
            type="file"
            accept="image/*"
            className="sr-only"
            data-testid="asset-qr-image"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (!file) return;
              void decodeImage(file).then((text) => {
                if (!text) setMessage("No QR code found in that image.");
                else handle(text);
              });
            }}
          />
        </label>
      </div>
      <video ref={video} className={camera ? "max-h-56 rounded" : "hidden"} muted playsInline />
      {message && (
        <p className="text-sm text-warn" role="status">
          {message}
        </p>
      )}
    </div>
  );
}
