/** Hard limits for untrusted input (oversized-packet defense, threat model T-D1/T-D2, TV-TM-5). */
export const LIMITS = {
  /** Encrypted bundle on the wire (bytes of the JSON text). */
  maxBundleBytes: 64 * 1024 * 1024,
  /** Decrypted evidence package (bytes of the JSON text). */
  maxPackageBytes: 64 * 1024 * 1024,
  maxEvents: 20_000,
  maxItems: 500,
  /** Single evidence file. */
  maxItemBytes: 25 * 1024 * 1024,
  maxCustodyNote: 500,
  /** scrypt cost ceilings accepted from a bundle or keyfile header (prevents CPU/memory amplification). */
  maxScryptLogN: 20,
  minScryptLogN: 14,
  maxScryptR: 8,
  maxScryptP: 1,
} as const;

/** Default scrypt cost for new bundles and keyfiles: N = 2^17, r = 8, p = 1 (about 128 MiB). */
export const DEFAULT_SCRYPT = { logN: 17, r: 8, p: 1 } as const;
