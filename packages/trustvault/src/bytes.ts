/**
 * Large-payload base64url (the shared `b64uDecode` caps input at 8 KiB for token parsing). Canonical form only:
 * no padding, and decoding rejects any text that does not re-encode identically.
 */
import { TrustVaultError } from "./spec";

export function encodeB64u(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeB64u(text: string, maxBytes: number): Uint8Array {
  if (Math.floor((text.length * 3) / 4) > maxBytes)
    throw new TrustVaultError("LimitExceeded", "encoded data exceeds the size limit");
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1)
    throw new TrustVaultError("ValidationError", "invalid base64url");
  const padded =
    text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new TrustVaultError("ValidationError", "invalid base64url");
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  if (encodeB64u(out) !== text)
    throw new TrustVaultError("ValidationError", "non-canonical base64url");
  return out;
}

export function randomBytes(n: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(n));
}
