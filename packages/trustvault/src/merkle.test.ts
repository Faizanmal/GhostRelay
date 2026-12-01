import { fromHex } from "@ghostrelay/kernel/core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { inclusionProof, merkleRoot, verifyInclusion } from "./merkle";

// Certificate Transparency reference vectors (RFC 6962 MTH over these 8 leaves, prefixes of length 1..8).
const LEAVES = [
  "",
  "00",
  "10",
  "2021",
  "3031",
  "40414243",
  "5051525354555657",
  "606162636465666768696a6b6c6d6e6f",
].map(fromHex);
const ROOTS = [
  "6e340b9cffb37a989ca544e6bb780a2c78901d3fb33738768511a30617afa01d",
  "fac54203e7cc696cf0dfcb42c92a1d9dbaf70ad9e621f4bd8d98662f00e3c125",
  "aeb6bcfe274b70a14fb067a5e5578264db0fa9b51af5e0ba159158f329e06e77",
  "d37ee418976dd95753c1c73862b9398fa2a2cf9b4ff0fdfe8b30cd95209614b7",
  "4e3bbb1f7b478dcfe71fb631631519a3bca12c9aefca1612bfce4c13a86264d4",
  "76e67dadbcdf1e10e1b74ddc608abd2f98dfb16fbce75277b5232a127f2087ef",
  "ddb89be403809e325750d3d263cd78929c2942b7942a34b77e122c9594a74c8c",
  "5dc9da79a70659a9ad559cb701ded9a2ab9d823aad2f4960cfe370eff4604328",
];

describe("RFC 6962 Merkle tree", () => {
  it("matches the empty-tree hash and the CT reference roots", () => {
    expect(merkleRoot([])).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    for (let n = 1; n <= 8; n++) expect(merkleRoot(LEAVES.slice(0, n))).toBe(ROOTS[n - 1]);
  });

  it("property: every inclusion proof verifies, and fails for another leaf, index or root", () => {
    fc.assert(
      fc.property(
        fc.array(fc.uint8Array({ minLength: 0, maxLength: 8 }), { minLength: 1, maxLength: 70 }),
        fc.nat(),
        (leaves, pick) => {
          const index = pick % leaves.length;
          const root = merkleRoot(leaves);
          const proof = inclusionProof(leaves, index);
          const leaf = leaves[index] as Uint8Array;
          expect(verifyInclusion(leaf, proof, root)).toBe(true);
          const other = new Uint8Array([...leaf, 1]);
          expect(verifyInclusion(other, proof, root)).toBe(false);
          if (leaves.length > 1) {
            const wrongIndex = (index + 1) % leaves.length;
            const sameBytes = (leaves[wrongIndex] as Uint8Array).join() === leaf.join();
            if (!sameBytes)
              expect(verifyInclusion(leaf, { ...proof, index: wrongIndex }, root)).toBe(false);
          }
          expect(verifyInclusion(leaf, proof, "00".repeat(32))).toBe(false);
          // Tree size is not bound by the audit path alone (RFC 9162 takes it from the signed tree head);
          // checkpoints sign `size` and `verifyEventInclusion` requires proof.size === checkpoint.size.
        },
      ),
      { numRuns: 1000 },
    );
  });

  it("rejects malformed proofs without throwing", () => {
    const root = merkleRoot(LEAVES);
    const proof = inclusionProof(LEAVES, 3);
    expect(verifyInclusion(LEAVES[3]!, { ...proof, path: ["zz"] }, root)).toBe(false);
    expect(verifyInclusion(LEAVES[3]!, { ...proof, index: -1 }, root)).toBe(false);
    expect(verifyInclusion(LEAVES[3]!, { ...proof, path: [] }, root)).toBe(false);
  });
});
