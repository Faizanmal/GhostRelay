/**
 * Tripwires (P-REPL-2). `guardLedger` wraps any object so that only the read methods of `LedgerView` can be
 * called; anything else (append, ingest, rebuild, markSynced, close, ...) throws and is recorded. The runtime
 * always hands TimeMachine a guarded view, so a regression fails loudly. `tripwire` builds a spy object for
 * effect executors in tests.
 */
import type { LedgerView } from "./ledger";
import { TimeMachineError } from "./errors";

const READ_ONLY = new Set(["linearized", "eventStatus"]);

export interface GuardedLedger {
  view: LedgerView;
  /** Names of members that were reached, in order. Reads included. */
  calls: string[];
  /** Names of members that tried to write (and were refused). */
  violations: string[];
}

export function guardLedger(target: LedgerView): GuardedLedger {
  const calls: string[] = [];
  const violations: string[] = [];
  const proxy = new Proxy(target, {
    get(obj, prop, receiver) {
      const name = String(prop);
      if (!READ_ONLY.has(name)) {
        // Property reads such as `then` (awaiting a value) must not look like writes.
        if (typeof Reflect.get(obj, prop, receiver) !== "function") return undefined;
        violations.push(name);
        return () => {
          throw new TimeMachineError(
            "LedgerWriteAttempt",
            `TimeMachine may only read the ledger; ${name}() was refused`,
          );
        };
      }
      calls.push(name);
      const fn = Reflect.get(obj, prop, receiver) as (...a: unknown[]) => unknown;
      return (...args: unknown[]) => fn.apply(obj, args);
    },
    set() {
      violations.push("set");
      throw new TimeMachineError("LedgerWriteAttempt", "TimeMachine may not mutate the ledger");
    },
    deleteProperty() {
      violations.push("delete");
      throw new TimeMachineError("LedgerWriteAttempt", "TimeMachine may not mutate the ledger");
    },
  });
  return { view: proxy, calls, violations };
}

/** An object whose every listed method fails the test if called, and records the attempt. */
export function tripwire<K extends string>(
  names: readonly K[],
): { effects: Record<K, () => never>; called: string[] } {
  const called: string[] = [];
  const effects = {} as Record<K, () => never>;
  for (const n of names) {
    effects[n] = () => {
      called.push(n);
      throw new Error(`effect ${n} was invoked during replay`);
    };
  }
  return { effects, called };
}
