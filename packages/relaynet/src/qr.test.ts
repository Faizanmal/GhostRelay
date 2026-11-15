/**
 * Optical path without a camera: frames are rendered to pixels with `qrcode`, decoded back with `jsqr`
 * (the same decoder the browser uses on camera frames) and assembled in random order with duplicates.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { exportBundle, importBundle, newKeyCode, openBundle, parseKeyCode } from "./bundle";
import { QrAssembler, decodeQrPixels, qrFrames, qrImage } from "./qr";
import { WS, anchors, founder, replica, signer, task } from "./test-support";

function optical(frame: string): string {
  const img = qrImage(frame, 3);
  const text = decodeQrPixels(img.data, img.width, img.height);
  if (text === null) throw new Error("QR not decodable");
  return text;
}

describe("QR transfer", () => {
  it("a single frame round-trips through pixels", () => {
    const data = new TextEncoder().encode("hello relaynet");
    const [frame] = qrFrames(data);
    const a = new QrAssembler();
    expect(a.push(optical(frame ?? ""))).toBe("complete");
    expect(new TextDecoder().decode(a.result())).toBe("hello relaynet");
  });

  it("an animated multi-frame bundle assembles in any order with duplicates and imports (property)", async () => {
    const f = await founder([]);
    for (let i = 0; i < 6; i++) await f.kernel.append(task(`t${String(i)}`));
    const code = newKeyCode();
    const { bytes } = await exportBundle({
      kernel: f.kernel,
      signer: f.signer,
      actor: f.actor,
      workspaceId: WS,
      anchors: anchors(),
      key: parseKeyCode(code),
    });
    const frames = qrFrames(bytes, 400);
    expect(frames.length).toBeGreaterThan(3);
    const decoded = frames.map(optical); // every frame survives rendering and decoding
    expect(decoded).toEqual(frames);
    await fc.assert(
      fc.asyncProperty(
        fc.shuffledSubarray(decoded, { minLength: decoded.length, maxLength: decoded.length }),
        fc.array(fc.nat({ max: decoded.length - 1 }), { maxLength: 6 }),
        async (order, dups) => {
          const a = new QrAssembler();
          for (const t of [
            ...order.slice(0, 2),
            ...dups.map((i) => decoded[i] ?? ""),
            ...order.slice(2),
          ])
            a.push(t);
          expect(a.complete()).toBe(true);
          const body = await openBundle(a.result(), parseKeyCode(code));
          const b = await replica("b", signer(2), "bea");
          await importBundle(b.kernel, body, WS);
          expect(b.kernel.stateHash()).toBe(f.kernel.stateHash());
        },
      ),
      { numRuns: 10 },
    );
  });

  it("resumes an interrupted scan, ignores other transfers and counts malformed frames", () => {
    const one = qrFrames(new Uint8Array(3000).fill(7), 500);
    const other = qrFrames(new Uint8Array(1000).fill(9), 500);
    const a = new QrAssembler();
    a.push(one[0] ?? "");
    a.push(one[3] ?? "");
    expect(a.progress()).toMatchObject({ received: 2, total: 6, missing: [1, 2, 4, 5] });
    expect(a.push(other[0] ?? "")).toBe("ignored");
    expect(a.push("GRQ1|garbage")).toBe("malformed");
    expect(a.push("https://example.com")).toBe("malformed");
    for (const fr of one) a.push(fr);
    expect(a.complete()).toBe(true);
    expect(a.result().every((b) => b === 7)).toBe(true);
    expect(a.progress().malformed).toBe(2);
  });

  it("detects frames whose content does not match the transfer digest", () => {
    const frames = qrFrames(new Uint8Array(1000).fill(1), 500);
    const a = new QrAssembler();
    const forged = (frames[1] ?? "").replace(/\|[^|]+$/, "|" + "AQEB".repeat(10));
    a.push(frames[0] ?? "");
    a.push(forged);
    expect(a.complete()).toBe(true);
    expect(() => a.result()).toThrow("does not match its digest");
  });

  it("abandons transfers that exceed the duration limit", () => {
    let now = 0;
    const frames = qrFrames(new Uint8Array(1000).fill(1), 500);
    const a = new QrAssembler(() => now, 1000);
    a.push(frames[0] ?? "");
    now = 5000;
    a.push(frames[1] ?? "");
    expect(a.progress().received).toBe(1); // restarted with only the new frame
  });
});
