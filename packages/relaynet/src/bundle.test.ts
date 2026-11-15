import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { b64uEncode } from "@ghostrelay/kernel/core";
import {
  BundleError,
  boundedGunzip,
  exportBundle,
  importBundle,
  newKeyCode,
  openBundle,
  parseKeyCode,
} from "./bundle";
import { WS, anchors, founder, replica, signer, task } from "./test-support";

const B = { signer: signer(2), actor: "bea", roles: ["operator" as const] };

async function setup() {
  const f = await founder([B]);
  for (let i = 0; i < 5; i++) await f.kernel.append(task(`t${String(i)}`));
  return f;
}

describe("encrypted workspace bundles", () => {
  it("round-trips with a key code and with a passphrase; import is idempotent", async () => {
    const f = await setup();
    const code = newKeyCode();
    const { bytes, events } = await exportBundle({
      kernel: f.kernel,
      signer: f.signer,
      actor: f.actor,
      workspaceId: WS,
      anchors: anchors(),
      key: parseKeyCode(code),
    });
    expect(events).toBe(f.kernel.status().events);
    const body = await openBundle(bytes, parseKeyCode(code));
    expect(body.anchors).toEqual(anchors());
    const b = await replica("b", B.signer, B.actor);
    const first = await importBundle(b.kernel, body, WS);
    expect(first.accepted).toBe(events);
    const again = await importBundle(b.kernel, body, WS);
    expect(again.accepted).toBe(0);
    expect(again.duplicate).toBe(events);
    expect(b.kernel.stateHash()).toBe(f.kernel.stateHash());

    const pass = await exportBundle({
      kernel: f.kernel,
      signer: f.signer,
      actor: f.actor,
      workspaceId: WS,
      anchors: anchors(),
      key: parseKeyCode("correct horse battery staple"),
    });
    await expect(
      openBundle(pass.bytes, parseKeyCode("correct horse battery stapl3")),
    ).rejects.toThrow("wrong key");
    expect(
      (await openBundle(pass.bytes, parseKeyCode("correct horse battery staple"))).events.length,
    ).toBe(events);
  });

  it("incremental bundles carry only what the recipient lacks; any import order converges", async () => {
    const f = await setup();
    const key = parseKeyCode(newKeyCode());
    const b = await replica("b", B.signer, B.actor);
    const base = await openBundle(
      (
        await exportBundle({
          kernel: f.kernel,
          signer: f.signer,
          actor: f.actor,
          workspaceId: WS,
          anchors: anchors(),
          key,
        })
      ).bytes,
      key,
    );
    await importBundle(b.kernel, base, WS);
    await f.kernel.append(task("later"));
    const inc = await exportBundle({
      kernel: f.kernel,
      signer: f.signer,
      actor: f.actor,
      workspaceId: WS,
      anchors: anchors(),
      key,
      since: b.kernel.frontier(),
    });
    expect(inc.events).toBe(1);
    const c = await replica("c", signer(3), "cai");
    await importBundle(c.kernel, await openBundle(inc.bytes, key), WS); // dependent first: pending
    expect(c.kernel.status().pending).toBe(1);
    await importBundle(c.kernel, base, WS);
    expect(c.kernel.status().pending).toBe(0);
    expect(c.kernel.stateHash()).toBe(f.kernel.stateHash());
  });

  it("rejects any corruption: bit flips, truncation, wrong workspace, forged signature (property)", async () => {
    const f = await setup();
    const key = parseKeyCode(newKeyCode());
    const { bytes } = await exportBundle({
      kernel: f.kernel,
      signer: f.signer,
      actor: f.actor,
      workspaceId: WS,
      anchors: anchors(),
      key,
    });
    await fc.assert(
      fc.asyncProperty(
        fc.nat({ max: bytes.length - 1 }),
        fc.integer({ min: 1, max: 255 }),
        async (at, xor) => {
          const bad = bytes.slice();
          bad[at] = (bad[at] ?? 0) ^ xor;
          await expect(openBundle(bad, key)).rejects.toBeInstanceOf(BundleError);
        },
      ),
      { numRuns: 150 },
    );
    await expect(openBundle(bytes.slice(0, bytes.length - 10), key)).rejects.toBeInstanceOf(
      BundleError,
    );
    await expect(openBundle(new TextEncoder().encode("not a bundle"), key)).rejects.toThrow(
      "not a GhostRelay bundle",
    );
    const body = await openBundle(bytes, key);
    const b = await replica("b", B.signer, B.actor);
    await expect(importBundle(b.kernel, { ...body, ws: "other" }, WS)).rejects.toThrow(
      "belongs to workspace",
    );
    // A bundle signed by someone else's key under a valid AEAD is refused: signature binds the creator.
    const forged = await exportBundle({
      kernel: f.kernel,
      signer: { deviceId: f.signer.deviceId, sign: () => B.signer.sign(new Uint8Array(1)) },
      actor: f.actor,
      workspaceId: WS,
      anchors: anchors(),
      key,
    });
    await expect(openBundle(forged.bytes, key)).rejects.toThrow("signature");
  });

  it("stops decompression bombs at the size and ratio limits", async () => {
    const zeros = new Uint8Array(8 * 1024 * 1024);
    const bomb = new Uint8Array(
      await new Response(
        new Blob([zeros]).stream().pipeThrough(new CompressionStream("gzip")),
      ).arrayBuffer(),
    );
    expect(bomb.length).toBeLessThan(64 * 1024);
    await expect(boundedGunzip(bomb, 2 * 1024 * 1024, 1000)).rejects.toThrow("exceeds the limit");
    await expect(boundedGunzip(bomb, 64 * 1024 * 1024, 10)).rejects.toThrow("exceeds the limit"); // ratio cap (min 1 MiB)
    expect((await boundedGunzip(bomb, 64 * 1024 * 1024, 100_000)).length).toBe(zeros.length);
    await expect(boundedGunzip(new Uint8Array([1, 2, 3, 4]), 1024, 10)).rejects.toThrow(
      "not valid gzip",
    );
  });

  it("validates key codes", () => {
    expect(() => parseKeyCode("GRK1." + b64uEncode(new Uint8Array(16)))).toThrow("32 bytes");
    expect(() => parseKeyCode("short")).toThrow("12 characters");
  });
});
