/**
 * Merkle tree hash and audit paths exactly as RFC 6962 §2.1 (Certificate Transparency), over SHA-256 from
 * @noble/hashes. Leaf hash = SHA-256(0x00 || leaf), node hash = SHA-256(0x01 || left || right). The split point
 * for n leaves is the largest power of two strictly less than n. Known-answer tests use the CT test vectors.
 */
import { concatBytes, fromHex, sha256Bytes, toHex } from "@ghostrelay/kernel/core";

const LEAF = new Uint8Array([0]);
const NODE = new Uint8Array([1]);

export function leafHash(leaf: Uint8Array): Uint8Array {
  return sha256Bytes(concatBytes(LEAF, leaf));
}

function nodeHash(left: Uint8Array, right: Uint8Array): Uint8Array {
  return sha256Bytes(concatBytes(NODE, left, right));
}

function split(n: number): number {
  let k = 1;
  while (k * 2 < n) k *= 2;
  return k;
}

function mth(hashes: readonly Uint8Array[]): Uint8Array {
  if (hashes.length === 0) return sha256Bytes(new Uint8Array());
  const [only] = hashes;
  if (hashes.length === 1 && only) return only;
  const k = split(hashes.length);
  return nodeHash(mth(hashes.slice(0, k)), mth(hashes.slice(k)));
}

/** Root over raw leaves (MTH). */
export function merkleRoot(leaves: readonly Uint8Array[]): string {
  return toHex(mth(leaves.map(leafHash)));
}

function path(m: number, hashes: readonly Uint8Array[]): Uint8Array[] {
  if (hashes.length <= 1) return [];
  const k = split(hashes.length);
  return m < k
    ? [...path(m, hashes.slice(0, k)), mth(hashes.slice(k))]
    : [...path(m - k, hashes.slice(k)), mth(hashes.slice(0, k))];
}

export interface InclusionProof {
  index: number;
  size: number;
  /** Audit path, leaf-to-root order, lowercase hex. */
  path: string[];
}

export function inclusionProof(leaves: readonly Uint8Array[], index: number): InclusionProof {
  if (!Number.isSafeInteger(index) || index < 0 || index >= leaves.length)
    throw new RangeError("leaf index out of range");
  return { index, size: leaves.length, path: path(index, leaves.map(leafHash)).map(toHex) };
}

/** RFC 9162 §2.1.3.2 verification algorithm (equivalent to RFC 6962 audit paths). Never throws. */
export function verifyInclusion(leaf: Uint8Array, proof: InclusionProof, rootHex: string): boolean {
  const { index, size } = proof;
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(size) || index < 0 || index >= size)
    return false;
  let fn = index;
  let sn = size - 1;
  let r = leafHash(leaf);
  try {
    for (const p of proof.path) {
      const node = fromHex(p);
      if (node.length !== 32 || sn === 0) return false;
      if (fn % 2 === 1 || fn === sn) {
        r = nodeHash(node, r);
        if (fn % 2 === 0) {
          while (fn % 2 === 0 && fn !== 0) {
            fn = Math.floor(fn / 2);
            sn = Math.floor(sn / 2);
          }
        }
      } else {
        r = nodeHash(r, node);
      }
      fn = Math.floor(fn / 2);
      sn = Math.floor(sn / 2);
    }
  } catch {
    return false;
  }
  return sn === 0 && toHex(r) === rootHex;
}
