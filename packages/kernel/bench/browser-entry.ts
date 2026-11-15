/** Browser bundle for the Chromium benchmark: real IndexedDB through Dexie. */
import { nobleStrictVerifier, webCryptoVerifier } from "../src/codec";
import type { SignedEvent } from "../src/envelope";
import { DexiePersistence } from "../src/persistence/dexie";
import { measure, type BenchResult } from "./workload";

declare global {
  interface Window {
    runBench: () => Promise<BenchResult[]>;
  }
}

window.runBench = async () => {
  const events = (await (await fetch("./events.json")).json()) as SignedEvent[];
  const results: BenchResult[] = [];
  for (const [label, verifier] of [
    ["noble", nobleStrictVerifier],
    ["webcrypto", webCryptoVerifier()],
  ] as const) {
    const prefix = `bench-${label}-${String(Date.now())}`;
    results.push(
      await measure(
        `chromium + Dexie 4.4.7 + IndexedDB`,
        events,
        (name) => new DexiePersistence(`${prefix}-${name}`),
        verifier,
      ),
    );
  }
  return results;
};
