import type { PendingIntent } from "./types";

/**
 * Bookkeeping for intents sent to Live: batches awaiting acknowledgement, intents awaiting a result,
 * and snapshots still owed after completed batches. It performs no I/O.
 */
export class ExecutionLedger {
  private batches: PendingIntent[][] = [];
  private byId = new Map<string, PendingIntent>();
  private snapshotsOwed = 0;

  register(batch: PendingIntent[]) {
    this.batches.push(batch);
  }

  /** The oldest unacknowledged batch (acks and protocol errors answer requests in send order). */
  nextBatch(): PendingIntent[] {
    return this.batches.shift() ?? [];
  }

  track(id: string, entry: PendingIntent) {
    this.byId.set(id, entry);
  }

  entry(id: string) {
    return this.byId.get(id);
  }

  /** Marks one intent of a batch as finished; the batch's last result obliges a fresh snapshot. */
  complete(entry: PendingIntent) {
    if (--entry.batch.remaining === 0) this.snapshotsOwed++;
  }

  release(id: string) {
    this.byId.delete(id);
  }

  snapshotReceived() {
    if (this.snapshotsOwed > 0) this.snapshotsOwed--;
  }

  isBusy() {
    return this.batches.length > 0 || this.byId.size > 0 || this.snapshotsOwed > 0;
  }

  reset() {
    this.batches = [];
    this.byId.clear();
    this.snapshotsOwed = 0;
  }
}
