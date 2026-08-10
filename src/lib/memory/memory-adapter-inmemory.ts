import type { MemoryStoreAdapter } from "./adapter";
import { MemoryNotFoundError } from "./errors";
import {
  applyTransaction,
  archiveOf,
  assertValid,
  listSnapshot,
  mergeSnapshot,
  recallSnapshot,
  statsSnapshot,
} from "./store-core";
import type { RevisionTransaction, StatusTransaction } from "./transactions";
import type {
  ImportResult,
  LineageId,
  MemoryArchive,
  MemoryId,
  MemoryQuery,
  MemoryRecord,
  MemoryStats,
  RecalledMemory,
} from "./types";

/** Test double and SSR-safe fallback. Implements the exact same contract. */
export class InMemoryMemoryAdapter implements MemoryStoreAdapter {
  private snapshot: MemoryRecord[] = [];
  private listeners = new Set<() => void>();
  private clock: () => string;

  constructor(options: { now?: () => string; seed?: MemoryRecord[] } = {}) {
    this.clock = options.now ?? (() => new Date().toISOString());
    if (options.seed) {
      assertValid(options.seed);
      this.snapshot = [...options.seed];
    }
  }

  async init(): Promise<void> {}

  private commit(next: MemoryRecord[]): void {
    this.snapshot = next;
    this.listeners.forEach((listener) => listener());
  }

  async putNewLineage(record: MemoryRecord): Promise<MemoryRecord> {
    const next = [...this.snapshot, record];
    assertValid(next);
    this.commit(next);
    return record;
  }

  async commitRevision(tx: RevisionTransaction): Promise<MemoryRecord> {
    this.commit(applyTransaction(this.snapshot, tx));
    return tx.next;
  }

  async setStatus(tx: StatusTransaction): Promise<MemoryRecord> {
    this.commit(applyTransaction(this.snapshot, tx));
    return tx.record;
  }

  async purgeLineage(lineageId: LineageId): Promise<void> {
    this.commit(this.snapshot.filter((record) => record.lineageId !== lineageId));
  }

  async get(id: MemoryId): Promise<MemoryRecord | null> {
    return this.snapshot.find((record) => record.id === id) ?? null;
  }

  async require(id: MemoryId): Promise<MemoryRecord> {
    const record = await this.get(id);
    if (!record) throw new MemoryNotFoundError(id);
    return record;
  }

  async lineage(lineageId: LineageId): Promise<MemoryRecord[]> {
    return this.snapshot
      .filter((record) => record.lineageId === lineageId)
      .sort((a, b) => (a.revision ?? 0) - (b.revision ?? 0) || (a.id < b.id ? -1 : 1));
  }

  async list(query: MemoryQuery): Promise<{ items: MemoryRecord[]; nextCursor?: string }> {
    return listSnapshot(this.snapshot, query);
  }

  async recall(query: MemoryQuery): Promise<RecalledMemory[]> {
    return recallSnapshot(this.snapshot, query);
  }

  async exportAll(): Promise<MemoryArchive> {
    return archiveOf(this.snapshot, this.clock());
  }

  async replaceAll(records: MemoryRecord[]): Promise<void> {
    assertValid(records);
    this.commit([...records]);
  }

  async mergeAll(records: MemoryRecord[]): Promise<ImportResult> {
    const { next, result } = mergeSnapshot(this.snapshot, records);
    this.commit(next);
    return result;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async stats(): Promise<MemoryStats> {
    return statsSnapshot(this.snapshot);
  }
}
