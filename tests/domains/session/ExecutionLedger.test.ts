import { describe, expect, it } from "vitest";
import type { Intent } from "musical-intent-protocol";
import { ExecutionLedger } from "@/domains/session/ExecutionLedger";
import type { PendingIntent } from "@/domains/session/types";

const play: Intent = { domain: "transport", intent: { action: "play" } };
const batchOf = (count: number): PendingIntent[] => {
  const batch = { remaining: count };
  return Array.from({ length: count }, () => ({ intent: play, contextRevision: 1, batch }));
};

describe("ExecutionLedger", () => {
  it("is idle until a batch is registered", () => {
    const ledger = new ExecutionLedger();
    expect(ledger.isBusy()).toBe(false);
    ledger.register(batchOf(1));
    expect(ledger.isBusy()).toBe(true);
  });

  it("hands out batches in the order they were sent", () => {
    const ledger = new ExecutionLedger();
    const first = batchOf(1);
    const second = batchOf(2);
    ledger.register(first);
    ledger.register(second);
    expect(ledger.nextBatch()).toBe(first);
    expect(ledger.nextBatch()).toBe(second);
    expect(ledger.nextBatch()).toEqual([]);
  });

  it("stays busy until results and the following snapshot have arrived", () => {
    const ledger = new ExecutionLedger();
    const [entry] = batchOf(1);
    ledger.register([entry]);
    ledger.nextBatch();
    ledger.track("a", entry);
    expect(ledger.entry("a")).toBe(entry);
    expect(ledger.isBusy()).toBe(true);

    ledger.complete(entry);
    ledger.release("a");
    expect(ledger.entry("a")).toBeUndefined();
    expect(ledger.isBusy()).toBe(true);

    ledger.snapshotReceived();
    expect(ledger.isBusy()).toBe(false);
  });

  it("awaits a single snapshot for a whole batch", () => {
    const ledger = new ExecutionLedger();
    const entries = batchOf(2);
    entries.forEach((entry, index) => ledger.track(`id-${index}`, entry));
    ledger.complete(entries[0]);
    ledger.release("id-0");
    ledger.snapshotReceived();
    expect(ledger.isBusy()).toBe(true);

    ledger.complete(entries[1]);
    ledger.release("id-1");
    ledger.snapshotReceived();
    expect(ledger.isBusy()).toBe(false);
  });

  it("ignores snapshots nobody is waiting for and clears on reset", () => {
    const ledger = new ExecutionLedger();
    ledger.snapshotReceived();
    expect(ledger.isBusy()).toBe(false);
    ledger.register(batchOf(1));
    ledger.track("a", batchOf(1)[0]);
    ledger.reset();
    expect(ledger.isBusy()).toBe(false);
    expect(ledger.entry("a")).toBeUndefined();
  });
});
