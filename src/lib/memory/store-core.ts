import { MemoryInvariantError, MemoryNotFoundError, MemoryTransitionError } from "./errors";
import { checkStore } from "./invariants";
import { compareRecords, matchesFilters, rankRecall } from "./ranking";
import { isPermittedTransition } from "./transitions";
import { affectedRecords, type MemoryTransaction } from "./transactions";
import {
  MEMORY_SCHEMA_VERSION,
  MEMORY_STATUSES,
  MEMORY_TYPES,
  MEMORY_VISIBILITIES,
} from "./types";
import type {
  ImportResult,
  MemoryArchive,
  MemoryQuery,
  MemoryRecord,
  MemoryStats,
  MemoryStatus,
  MemoryType,
  MemoryVisibility,
  RecalledMemory,
} from "./types";

/**
 * Pure snapshot operations shared by every adapter, so the in-memory double and
 * the IndexedDB adapter cannot drift apart in behaviour.
 */

export function applyTransaction(
  snapshot: MemoryRecord[],
  tx: MemoryTransaction,
): MemoryRecord[] {
  const byId = new Map(snapshot.map((r) => [r.id, r]));

  if (tx.kind === "status") {
    const existing = byId.get(tx.id);
    if (!existing) throw new MemoryNotFoundError(tx.id);
    if (existing.status !== tx.from) throw new MemoryTransitionError(tx.id, existing.status, tx.to);
    if (!isPermittedTransition(tx.from, tx.to))
      throw new MemoryTransitionError(tx.id, tx.from, tx.to);
  }

  if (tx.kind === "revision" && tx.previous) {
    const existing = byId.get(tx.previous.id);
    if (!existing) throw new MemoryNotFoundError(tx.previous.id);
    if (existing.status !== "active")
      throw new MemoryTransitionError(tx.previous.id, existing.status, "superseded");
  }

  for (const record of affectedRecords(tx)) {
    byId.set(record.id, record);
  }

  const next = [...byId.values()];
  assertValid(next);
  return next;
}

export function assertValid(snapshot: MemoryRecord[]): void {
  const problems = checkStore(snapshot);
  if (problems.length > 0) throw new MemoryInvariantError(problems);
}

export function listSnapshot(
  snapshot: MemoryRecord[],
  query: MemoryQuery,
): { items: MemoryRecord[]; nextCursor?: string } {
  const filtered = snapshot.filter((record) => matchesFilters(record, query)).sort(compareRecords);
  const start = query.cursor ? Math.max(0, filtered.findIndex((r) => r.id === query.cursor)) : 0;
  const limit = query.limit ?? filtered.length;
  const items = filtered.slice(start, start + limit);
  const next = filtered[start + limit];
  return next ? { items, nextCursor: next.id } : { items };
}

export function recallSnapshot(snapshot: MemoryRecord[], query: MemoryQuery): RecalledMemory[] {
  return rankRecall(snapshot, query);
}

export function statsSnapshot(snapshot: MemoryRecord[]): MemoryStats {
  const byStatus = Object.fromEntries(MEMORY_STATUSES.map((s) => [s, 0])) as Record<
    MemoryStatus,
    number
  >;
  const byType = Object.fromEntries(MEMORY_TYPES.map((t) => [t, 0])) as Record<MemoryType, number>;
  const byVisibility = Object.fromEntries(MEMORY_VISIBILITIES.map((v) => [v, 0])) as Record<
    MemoryVisibility,
    number
  >;
  const lineages = new Set<string>();

  for (const record of snapshot) {
    byStatus[record.status] += 1;
    byType[record.type] += 1;
    byVisibility[record.visibility] += 1;
    lineages.add(record.lineageId);
  }

  return { total: snapshot.length, byStatus, byType, byVisibility, lineages: lineages.size };
}

export function archiveOf(snapshot: MemoryRecord[], exportedAt: string): MemoryArchive {
  return {
    schemaVersion: MEMORY_SCHEMA_VERSION,
    exportedAt,
    records: [...snapshot].sort((a, b) =>
      a.lineageId === b.lineageId
        ? (a.revision ?? 0) - (b.revision ?? 0) || (a.id < b.id ? -1 : 1)
        : a.lineageId < b.lineageId
          ? -1
          : 1,
    ),
  };
}

/** Idempotent by id. Validates the resulting snapshot before it is returned. */
export function mergeSnapshot(
  snapshot: MemoryRecord[],
  incoming: MemoryRecord[],
): { next: MemoryRecord[]; result: ImportResult } {
  const byId = new Map(snapshot.map((r) => [r.id, r]));
  let added = 0;
  let updated = 0;
  let skipped = 0;

  for (const record of incoming) {
    const existing = byId.get(record.id);
    if (!existing) {
      byId.set(record.id, record);
      added += 1;
    } else if (JSON.stringify(existing) === JSON.stringify(record)) {
      skipped += 1;
    } else {
      byId.set(record.id, record);
      updated += 1;
    }
  }

  const next = [...byId.values()];
  assertValid(next);
  return { next, result: { added, updated, skipped, total: incoming.length } };
}
