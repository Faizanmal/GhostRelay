/**
 * `hashing-v1` embeddings, identical to the hub's default provider so offline queries can be compared with the
 * vectors shipped in a signed bundle. Lexical and sub-word similarity only; not semantic.
 */
import { contentStems } from "./text";

export const HASHING_MODEL = "hashing-v1";
export const HASHING_DEFAULT_DIM = 256;

const enc = new TextEncoder();

export function fnv1a32(data: Uint8Array): number {
  let h = 0x811c9dc5;
  for (const b of data) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function hashingFeatures(text: string): Map<string, number> {
  const stems = contentStems(text);
  const feats = new Map<string, number>();
  const add = (k: string, w: number) => feats.set(k, (feats.get(k) ?? 0) + w);
  for (const s of stems) add(`u:${s}`, 1);
  for (let i = 0; i + 1 < stems.length; i++) add(`b:${stems[i] ?? ""} ${stems[i + 1] ?? ""}`, 0.5);
  for (const s of stems) {
    if (s.length < 5) continue;
    const padded = `^${s}$`;
    for (let i = 0; i + 3 <= padded.length; i++) add(`c:${padded.slice(i, i + 3)}`, 0.15);
  }
  return feats;
}

export function normalize(vec: number[]): number[] {
  const norm = Math.sqrt(vec.reduce((s, x) => s + x * x, 0));
  return norm === 0 ? vec : vec.map((x) => x / norm);
}

export function hashingVector(text: string, dim = HASHING_DEFAULT_DIM): number[] {
  const vec = new Array<number>(dim).fill(0);
  for (const [feat, weight] of hashingFeatures(text)) {
    const h = fnv1a32(enc.encode(feat));
    const i = h % dim;
    vec[i] = (vec[i] ?? 0) + (h >>> 31 === 0 ? weight : -weight);
  }
  return normalize(vec);
}

export function hashingModelId(dim: number): string {
  return dim === HASHING_DEFAULT_DIM ? HASHING_MODEL : `${HASHING_MODEL}-d${String(dim)}`;
}

export function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}
