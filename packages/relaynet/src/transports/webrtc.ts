/**
 * WebRTC data channel link with manual signaling (ADR 0022). No STUN/TURN servers are configured, so only
 * host candidates are used: same machine or LAN, no internet dependency. The offer and answer are exchanged
 * as compact codes (text or QR), which is the explicit pairing step.
 */
import { b64uDecode, b64uEncode } from "@ghostrelay/kernel/core";
import { WEBRTC_MAX_FRAME_BYTES } from "../limits";
import type { Link } from "../transport";

const PREFIX = "GRRTC1.";

async function gzip(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzip(bytes: Uint8Array, maxBytes = 64 * 1024): Promise<string> {
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("signaling code too large");
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(await new Blob(chunks as BlobPart[]).arrayBuffer());
}

export async function encodeSignal(kind: "offer" | "answer", sdp: string): Promise<string> {
  return PREFIX + b64uEncode(await gzip(JSON.stringify({ kind, sdp })));
}

export async function decodeSignal(code: string, expected: "offer" | "answer"): Promise<string> {
  const trimmed = code.trim();
  if (!trimmed.startsWith(PREFIX) || trimmed.length > 16_384)
    throw new Error("not a GhostRelay WebRTC code");
  const parsed = JSON.parse(await gunzip(b64uDecode(trimmed.slice(PREFIX.length)))) as {
    kind?: unknown;
    sdp?: unknown;
  };
  if (parsed.kind !== expected || typeof parsed.sdp !== "string")
    throw new Error(`expected an ${expected} code`);
  return parsed.sdp;
}

function waitForIce(pc: RTCPeerConnection, timeoutMs: number): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    pc.addEventListener("icegatheringstatechange", () => {
      if (pc.iceGatheringState === "complete") {
        clearTimeout(timer);
        resolve();
      }
    });
  });
}

function channelLink(pc: RTCPeerConnection, channel: RTCDataChannel): Link {
  channel.binaryType = "arraybuffer";
  const link: Link = {
    onMessage: null,
    onClose: null,
    send(bytes) {
      if (channel.readyState !== "open") throw new Error("data channel not open");
      if (bytes.length > WEBRTC_MAX_FRAME_BYTES)
        throw new Error("frame exceeds the WebRTC message limit");
      channel.send(bytes as Uint8Array<ArrayBuffer>);
    },
    bufferedAmount: () => channel.bufferedAmount,
    close() {
      channel.close();
      pc.close();
    },
  };
  channel.addEventListener("message", (ev: MessageEvent) => {
    const data: unknown = ev.data;
    if (data instanceof ArrayBuffer) link.onMessage?.(new Uint8Array(data));
  });
  channel.addEventListener("close", () => link.onClose?.("data channel closed"));
  pc.addEventListener("connectionstatechange", () => {
    if (pc.connectionState === "failed" || pc.connectionState === "closed")
      link.onClose?.(`peer connection ${pc.connectionState}`);
  });
  return link;
}

function openChannel(
  pc: RTCPeerConnection,
  channel: RTCDataChannel,
  timeoutMs: number,
): Promise<Link> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("WebRTC connection timed out"));
    }, timeoutMs);
    const done = () => {
      clearTimeout(timer);
      resolve(channelLink(pc, channel));
    };
    if (channel.readyState === "open") done();
    else channel.addEventListener("open", done, { once: true });
  });
}

/** Initiator: create an offer code; call `accept(answerCode)` to obtain the link. */
export async function createOffer(
  options: { timeoutMs?: number } = {},
): Promise<{ code: string; accept: (answer: string) => Promise<Link>; cancel: () => void }> {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const channel = pc.createDataChannel("relaynet", { ordered: true });
  await pc.setLocalDescription(await pc.createOffer());
  await waitForIce(pc, 3000);
  const code = await encodeSignal("offer", pc.localDescription?.sdp ?? "");
  return {
    code,
    accept: async (answer) => {
      await pc.setRemoteDescription({ type: "answer", sdp: await decodeSignal(answer, "answer") });
      return openChannel(pc, channel, options.timeoutMs ?? 20_000);
    },
    cancel: () => {
      pc.close();
    },
  };
}

/** Responder: take an offer code, return the answer code and a promise for the link. */
export async function answerOffer(
  offer: string,
  options: { timeoutMs?: number } = {},
): Promise<{ code: string; link: Promise<Link> }> {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const channelPromise = new Promise<RTCDataChannel>((resolve) => {
    pc.addEventListener("datachannel", (ev: RTCDataChannelEvent) => {
      resolve(ev.channel);
    });
  });
  await pc.setRemoteDescription({ type: "offer", sdp: await decodeSignal(offer, "offer") });
  await pc.setLocalDescription(await pc.createAnswer());
  await waitForIce(pc, 3000);
  const code = await encodeSignal("answer", pc.localDescription?.sdp ?? "");
  return {
    code,
    link: channelPromise.then((ch) => openChannel(pc, ch, options.timeoutMs ?? 20_000)),
  };
}
