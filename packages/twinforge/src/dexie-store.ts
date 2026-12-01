/**
 * IndexedDB telemetry store (browser) via Dexie. Owner: twinforge.telemetry. One database per workspace,
 * separate from the ledger database: raw readings are not facts (ADR 0013).
 */
import Dexie, { type Table } from "dexie";
import type { Reading, TelemetryStore } from "./telemetry";

class TelemetryDb extends Dexie {
  readings!: Table<Reading, [string, number]>;
  constructor(name: string) {
    super(name);
    this.version(1).stores({ readings: "[s+t], t" });
  }
}

export class DexieTelemetryStore implements TelemetryStore {
  private readonly db: TelemetryDb;

  constructor(name: string) {
    this.db = new TelemetryDb(name);
  }

  async put(readings: readonly Reading[]): Promise<Reading[]> {
    if (!readings.length) return [];
    return this.db.transaction("rw", this.db.readings, async () => {
      const keys = readings.map((r): [string, number] => [r.s, r.t]);
      const existing = await this.db.readings.bulkGet(keys);
      const seen = new Set<string>();
      const fresh = readings.filter((r, i) => {
        const k = `${r.s}@${String(r.t)}`;
        if (existing[i] || seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      if (fresh.length) await this.db.readings.bulkAdd(fresh.map((r) => ({ ...r })));
      return fresh;
    });
  }

  range(stream: string, from: number, to: number): Promise<Reading[]> {
    return this.db.readings
      .where("[s+t]")
      .between([stream, from], [stream, to], true, true)
      .toArray();
  }

  async latest(stream: string, at = Number.MAX_SAFE_INTEGER): Promise<Reading | null> {
    return (
      (await this.db.readings
        .where("[s+t]")
        .between([stream, Dexie.minKey], [stream, at], true, true)
        .last()) ?? null
    );
  }

  prune(before: number): Promise<number> {
    return this.db.readings.where("t").below(before).delete();
  }

  count(): Promise<number> {
    return this.db.readings.count();
  }

  close(): void {
    this.db.close();
  }
}
