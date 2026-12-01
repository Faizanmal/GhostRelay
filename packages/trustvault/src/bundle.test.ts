import { sha256Hex } from "@ghostrelay/kernel/core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  openBundle,
  parseBundle,
  recipientKeyPair,
  sealBundle,
  type EncryptedBundle,
} from "./bundle";
import { encodeB64u, decodeB64u } from "./bytes";
import { buildEvidencePackage } from "./package";
import { EvidenceStore, MemoryBlobBackend } from "./store";
import { TrustVaultError } from "./spec";
import { ANCHORS, FOUNDER, TEST_COST, incident, workspace } from "./test-support";
import { verifyEvidencePackage } from "./verify";

const PASS = "correct horse battery staple";

async function material() {
  const k = await workspace();
  await incident(k, "inc-1", "Flooded cable vault");
  const store = new EvidenceStore(new MemoryBlobBackend());
  const photo = new TextEncoder().encode("photo of the cable vault");
  await store.put(photo);
  await k.append({
    type: "evidence.custody.recorded",
    aggregate: { type: "evidence_item", id: sha256Hex(photo) },
    payload: {
      sha256: sha256Hex(photo),
      action: "collected",
      from: null,
      to: null,
      location: "Vault 2",
      manifestId: null,
      note: "",
    },
  });
  return buildEvidencePackage({
    kernel: k,
    signer: FOUNDER.signer,
    actor: FOUNDER.actor,
    anchors: ANCHORS,
    subject: { type: "incident", id: "inc-1" },
    select: (e) => e.header.agg.id === "inc-1" || e.header.agg.type === "evidence_item",
    store,
  });
}

const flipCt = (b: EncryptedBundle, i: number): EncryptedBundle => {
  const ct = decodeB64u(b.ct, 1 << 26);
  ct[i % ct.length] = ct[i % ct.length]! ^ 1;
  return { ...b, ct: encodeB64u(ct) };
};

describe("encrypted portable bundles", () => {
  it("round-trips with a passphrase and verifies after decryption", async () => {
    const { pkg, files } = await material();
    const sealed = sealBundle(pkg, files, {
      kind: "passphrase",
      passphrase: PASS,
      cost: TEST_COST,
    });
    expect(JSON.stringify(sealed)).not.toContain("cable vault"); // contents are encrypted
    const opened = openBundle(parseBundle(JSON.stringify(sealed)), {
      kind: "passphrase",
      passphrase: PASS,
    });
    expect(verifyEvidencePackage(opened.pkg, opened.files, { anchors: ANCHORS }).overall).toBe(
      "valid",
    );
  });

  it("round-trips to an X25519 recipient key", async () => {
    const { pkg, files } = await material();
    const r = recipientKeyPair();
    const sealed = sealBundle(pkg, files, { kind: "recipient", publicKey: r.publicKey });
    const opened = openBundle(sealed, { kind: "recipient", secretKey: r.secretKey });
    expect(opened.pkg.manifest.manifestId).toBe(pkg.manifest.manifestId);
    const wrong = recipientKeyPair();
    expect(() => openBundle(sealed, { kind: "recipient", secretKey: wrong.secretKey })).toThrow(
      /cannot be decrypted/,
    );
  });

  it("rejects a wrong passphrase, a header edit, a foreign workspace and excessive KDF cost", async () => {
    const { pkg, files } = await material();
    const sealed = sealBundle(pkg, files, {
      kind: "passphrase",
      passphrase: PASS,
      cost: TEST_COST,
    });
    expect(() =>
      openBundle(sealed, { kind: "passphrase", passphrase: "not the passphrase" }),
    ).toThrow(TrustVaultError);
    // Header is authenticated: relabeling the workspace breaks decryption.
    expect(() =>
      openBundle({ ...sealed, ws: "ws-other" }, { kind: "passphrase", passphrase: PASS }),
    ).toThrow(/cannot be decrypted/);
    expect(() => openBundle(sealed, { kind: "passphrase", passphrase: PASS }, "ws-other")).toThrow(
      /belongs to workspace/,
    );
    const costly = { ...sealed, kdf: { ...sealed.kdf, logN: 30 } };
    expect(() => parseBundle(JSON.stringify(costly))).toThrow(/bundle header/);
  });

  it("rejects oversized and malformed input before parsing or decrypting", () => {
    expect(() => parseBundle("x".repeat(64 * 1024 * 1024 + 1))).toThrow(/size limit/);
    expect(() => parseBundle("{not json")).toThrow(/not valid JSON/);
    expect(() => parseBundle(JSON.stringify({ v: 1 }))).toThrow(/no ciphertext/);
  });

  it("property: flipping any ciphertext bit makes decryption fail", async () => {
    const { pkg, files } = await material();
    const r = recipientKeyPair();
    const sealed = sealBundle(pkg, files, { kind: "recipient", publicKey: r.publicKey });
    fc.assert(
      fc.property(fc.nat(), (i) => {
        expect(() =>
          openBundle(flipCt(sealed, i), { kind: "recipient", secretKey: r.secretKey }),
        ).toThrow(/cannot be decrypted/);
      }),
      { numRuns: 100 },
    );
  });
});
