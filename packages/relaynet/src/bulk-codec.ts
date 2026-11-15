/**
 * Base64url for bulk data (sealed frames, file chunks). The token codec in @ghostrelay/trust caps input at
 * 8192 characters on purpose (tokens and keys); frames are bounded by the transport limits instead
 * (`maxFrameBytes`, checked before decoding). Decoding is strict: only the canonical form is accepted.
 */
const CHUNK = 0x6000; // multiple of 3, so chunked btoa output concatenates without padding

export function bulkEncode(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const part = bytes.subarray(i, i + CHUNK);
    let binary = "";
    for (let j = 0; j < part.length; j += 0x2000) {
      binary += String.fromCharCode(...part.subarray(j, j + 0x2000));
    }
    out += btoa(binary);
  }
  return out.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export class BulkCodecError extends Error {
  override readonly name = "BulkCodecError";
}

export function bulkDecode(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1)
    throw new BulkCodecError("invalid base64url");
  const padded =
    text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new BulkCodecError("invalid base64url");
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  // Canonical form only: re-encoding the final group must reproduce the input (no stray trailing bits).
  const tailStart = Math.max(0, Math.floor((bytes.length - 1) / 3) * 3);
  const tail = bulkEncode(bytes.subarray(tailStart));
  if (text.slice((tailStart / 3) * 4) !== tail) throw new BulkCodecError("non-canonical base64url");
  return bytes;
}
