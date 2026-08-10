import type { LineageId, MemoryId, MemoryRecord, MemoryStatus } from "./types";

/**
 * Adapters apply these as a single atomic unit. They describe *what the store
 * should look like afterwards*; all policy has already been decided upstream.
 */

export interface RevisionTransaction {
  kind: "revision";
  lineageId: LineageId;
  /** The record entering the authoritative chain (already carrying revision + supersedesId). */
  next: MemoryRecord;
  /** The record leaving "active", already flipped to "superseded" with supersededById set. */
  previous?: MemoryRecord;
  /** Extra records to write in the same transaction (e.g. rejected competing candidates). */
  alsoWrite?: MemoryRecord[];
}

export interface StatusTransaction {
  kind: "status";
  id: MemoryId;
  from: MemoryStatus;
  to: MemoryStatus;
  /** The full record as it should be persisted. */
  record: MemoryRecord;
  alsoWrite?: MemoryRecord[];
}

export type MemoryTransaction = RevisionTransaction | StatusTransaction;

export function revisionTx(init: Omit<RevisionTransaction, "kind">): RevisionTransaction {
  return { kind: "revision", ...init };
}

export function statusTx(init: Omit<StatusTransaction, "kind">): StatusTransaction {
  return { kind: "status", ...init };
}

export function affectedRecords(tx: MemoryTransaction): MemoryRecord[] {
  if (tx.kind === "revision") {
    return [tx.next, ...(tx.previous ? [tx.previous] : []), ...(tx.alsoWrite ?? [])];
  }
  return [tx.record, ...(tx.alsoWrite ?? [])];
}
