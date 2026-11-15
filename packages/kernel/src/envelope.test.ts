import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { canonicalJson, nobleStrictVerifier, sha256Hex, utf8, webCryptoVerifier } from "./codec";
import {
  checkStructure,
  headerId,
  payloadDigest,
  signHeader,
  verifyIntegrity,
  type EventHeader,
  type SignedEvent,
} from "./envelope";
import { seedSigner, WS } from "./test-support";

const signer = seedSigner(9);

function header(over: Partial<EventHeader> = {}): EventHeader {
  const payload = { title: "Pump check", siteId: "site-1", assetId: null, priority: "high" };
  return {
    v: 1,
    ws: WS,
    dev: signer.deviceId,
    actor: "user-9",
    seq: 1,
    prev: null,
    deps: [],
    lamport: 1,
    wall: 1_800_000_000_000,
    agg: { type: "task", id: "task-1" },
    type: "task.created",
    schema: 2,
    payloadDigest: payloadDigest(payload),
    ...over,
  };
}

async function sample(): Promise<SignedEvent> {
  return signHeader(
    header(),
    { title: "Pump check", siteId: "site-1", assetId: null, priority: "high" },
    signer,
  );
}

describe("canonical serialization", () => {
  it("sorts keys by UTF-16 code units like RFC 8785 §3.2.3", () => {
    const input = {
      "\u20ac": "Euro Sign",
      "\r": "Carriage Return",
      "\ufb33": "Hebrew Letter Dalet With Dagesh",
      "1": "One",
      "\ud83d\ude00": "Emoji: Grinning Face",
      "\u0080": "Control",
      "\u00f6": "Latin Small Letter O With Diaeresis",
    };
    // Read the key order from the string itself (JS objects list integer-like keys first).
    const out = canonicalJson(input);
    const order = ["\r", "1", "\u0080", "\u00f6", "\u20ac", "\ud83d\ude00", "\ufb33"].map((k) =>
      out.indexOf(JSON.stringify(k) + ":"),
    );
    expect(order.every((pos, i) => pos >= 0 && (i === 0 || pos > (order[i - 1] ?? -1)))).toBe(true);
    expect(out.startsWith('{"\\r":"Carriage Return","1":"One"')).toBe(true);
  });

  it("rejects floats and non-safe integers in signed data", () => {
    expect(() => canonicalJson({ a: 1.5 })).toThrow();
    expect(() => canonicalJson({ a: 2 ** 60 })).toThrow();
  });

  it("is independent of key insertion order (property)", () => {
    fc.assert(
      fc.property(
        fc.dictionary(
          fc.string({ maxLength: 6 }),
          fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null)),
          { maxKeys: 8 },
        ),
        (obj) => {
          const reversed = Object.fromEntries(Object.entries(obj).reverse());
          expect(canonicalJson(reversed)).toBe(canonicalJson(obj));
        },
      ),
    );
  });
});

describe("event envelope", () => {
  it("derives the id from the canonical header and verifies", async () => {
    const e = await sample();
    expect(e.id).toBe(headerId(e.header));
    expect(e.id).toBe(sha256Hex(utf8(canonicalJson(e.header as never))));
    expect(verifyIntegrity(e)).toBeNull();
  });

  it("rejects unknown header fields, unsorted deps and prev/seq mismatch", async () => {
    const e = await sample();
    expect(verifyIntegrity({ ...e, header: { ...e.header, extra: 1 } })?.problem).toBe("schema");
    expect(
      verifyIntegrity({ ...e, header: { ...e.header, deps: ["b".repeat(64), "a".repeat(64)] } })
        ?.problem,
    ).toBe("schema");
    expect(verifyIntegrity({ ...e, header: { ...e.header, seq: 2 } })?.problem).toBe("schema");
    expect(verifyIntegrity({ ...e, extra: true })?.problem).toBe("schema");
  });

  it("rejects a float hidden in the payload", async () => {
    const e = await sample();
    expect(verifyIntegrity({ ...e, payload: { ...e.payload, ratio: 0.5 } })?.problem).toBe(
      "schema",
    );
  });

  it("detects any modification of header, signature or payload (P-TAMP-1, property)", async () => {
    const e = await sample();
    const text = JSON.stringify(e);
    fc.assert(
      fc.property(
        fc.nat({ max: text.length - 1 }),
        fc.constantFrom("0", "1", "a", "f", "Z", "_", "-"),
        (index, ch) => {
          fc.pre(text[index] !== ch);
          const mutated = text.slice(0, index) + ch + text.slice(index + 1);
          let parsed: unknown;
          try {
            parsed = JSON.parse(mutated);
          } catch {
            return; // not even JSON: rejected before ingestion
          }
          // A mutation can only be accepted if it produced the identical event (e.g. inside JSON whitespace).
          if (JSON.stringify(parsed) === text) return;
          expect(verifyIntegrity(parsed)).not.toBeNull();
        },
      ),
      { numRuns: 300 },
    );
  }, 60_000);
});

describe("verifiers", () => {
  it("noble strict and WebCrypto agree on honest and tampered signatures (property)", async () => {
    const web = webCryptoVerifier();
    const e = await sample();
    const s = checkStructure(e);
    if ("problem" in s) throw new Error(s.problem);
    expect(nobleStrictVerifier.verify(s.publicKey, s.message, s.signature)).toBe(true);
    expect(await web.verify(s.publicKey, s.message, s.signature)).toBe(true);
    await fc.assert(
      fc.asyncProperty(
        fc.nat({ max: 63 }),
        fc.integer({ min: 1, max: 255 }),
        fc.boolean(),
        async (index, xor, onMessage) => {
          const sig = s.signature.slice();
          const msg = s.message.slice();
          if (onMessage) msg[index % msg.length] = (msg[index % msg.length] ?? 0) ^ xor;
          else sig[index] = (sig[index] ?? 0) ^ xor;
          expect(nobleStrictVerifier.verify(s.publicKey, msg, sig)).toBe(false);
          expect(await web.verify(s.publicKey, msg, sig)).toBe(false);
        },
      ),
      { numRuns: 100 },
    );
  });
});
