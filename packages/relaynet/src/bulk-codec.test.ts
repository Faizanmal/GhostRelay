/**
 * Bulk base64url codec (sealed frames, file chunks) and the regression it fixes: sealed frames above 8192
 * base64 characters failed authentication because the token codec caps its input (design review C-29).
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { b64uEncode } from "@ghostrelay/kernel/core";
import { bulkDecode, bulkEncode, BulkCodecError } from "./bulk-codec";
import { LoopbackNetwork } from "./transports/loopback";
import { connect, converged, founder, replica, signer, waitFor } from "./test-support";

describe("bulk base64url codec", () => {
  it("round-trips any bytes and matches the token codec on small inputs (property)", () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 70_000 }), (bytes) => {
        const text = bulkEncode(bytes);
        expect(Array.from(bulkDecode(text))).toEqual(Array.from(bytes));
        if (bytes.length <= 6000) expect(text).toBe(b64uEncode(bytes));
      }),
      { numRuns: 60 },
    );
  });

  it("accepts large inputs and rejects malformed or non-canonical text", () => {
    const big = new Uint8Array(3 * 1024 * 1024).map((_, i) => (i * 7) & 255);
    expect(bulkDecode(bulkEncode(big)).length).toBe(big.length);
    expect(() => bulkDecode("ab+c")).toThrow(BulkCodecError);
    expect(() => bulkDecode("abcde")).toThrow(BulkCodecError); // length % 4 == 1
    expect(() => bulkDecode("AB")).toThrow(BulkCodecError); // non-zero trailing bits ("AA" is canonical)
    expect(Array.from(bulkDecode("AA"))).toEqual([0]);
  });
});

describe("large sealed frames", () => {
  it("a batch far above 8 KiB syncs in one session (regression for C-29)", async () => {
    const B = { signer: signer(2), actor: "bea", roles: ["operator" as const] };
    const f = await founder([B]);
    const b = await replica("b", B.signer, B.actor);
    await b.kernel.ingest(f.kernel.linearized());
    await f.kernel.append({
      type: "incident.declared",
      aggregate: { type: "incident", id: "big" },
      payload: { title: "Flood", severity: 3, assetId: null },
    });
    for (let i = 0; i < 60; i++) {
      await f.kernel.append({
        type: "incident.note.added",
        aggregate: { type: "incident", id: "big" },
        payload: { noteId: `n${String(i)}`, text: "x".repeat(1900) },
      });
    }
    const net = new LoopbackNetwork(2);
    const [sf, sb] = connect(net, f, b);
    await waitFor(() => converged([f, b]), 20_000, "large batch converges");
    expect(sb.stats.violations).toBe(0);
    expect(sf.stats.bytesOut).toBeGreaterThan(100_000);
    for (const x of [f, b]) x.node.close();
  });
});
