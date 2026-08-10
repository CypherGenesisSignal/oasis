import { openDB, type IDBPDatabase } from "idb";

import type { MemoryStoreAdapter } from "./adapter";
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

const DB_NAME = "memory-pool";
const DB_VERSION = 1;
const STORE = "records";

/**
 * Local-first persistence. Every mutation runs inside one IndexedDB
 * readwrite transaction: read the snapshot, apply the domain transaction,
 * validate invariants, write the result. Failure aborts the whole thing.
 */
export class IndexedDbMemoryAdapter implements MemoryStoreAdapter {
  private db: IDBPDatabase | null = null;
  private listeners = new Set<() => void>();
  private clock: () => string;
  private name: string;

  constructor(options: { now?: () => string; databaseName?: string } = {}) {
    this.clock = options.now ?? (() => new Date().toISOString());
    this.name = options.databaseName ?? DB_NAME;
  }

  async init(): Promise<void> {
    if (this.db) return;
    this.db = await openDB(this.name, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: "id" });
          store.createIndex("lineageId", "lineageId");
        }
      },
    });
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }

  private async database(): Promise<IDBPDatabase> {
    if (!this.db) await this.init();
    return this.db!;
  }

  private notify(): void {
    this.listeners.forEach((listener) => listener());
  }

  /** Read-modify-write inside a single IndexedDB transaction. */
  private async mutate(
    reducer: (snapshot: MemoryRecord[]) => MemoryRecord[],
  ): Promise<MemoryRecord[]> {
    const db = await this.database();
    const tx = db.transaction(STORE, "readwrite");
    // An aborted transaction rejects tx.done; swallow it here so the original
    // domain error is what callers see (and nothing escapes unhandled).
    const settled = tx.done.catch(() => undefined);
    try {
      const snapshot = (await tx.store.getAll()) as MemoryRecord[];
      const next = reducer(snapshot);
      await tx.store.clear();
      for (const record of next) await tx.store.put(record);
      await tx.done;
      this.notify();
      return next;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* already aborted */
      }
      await settled;
      throw error;
    }
  }

  private async snapshot(): Promise<MemoryRecord[]> {
    const db = await this.database();
    return (await db.getAll(STORE)) as MemoryRecord[];
  }

  async putNewLineage(record: MemoryRecord): Promise<MemoryRecord> {
    await this.mutate((snapshot) => {
      const next = [...snapshot, record];
      assertValid(next);
      return next;
    });
    return record;
  }

  async commitRevision(tx: RevisionTransaction): Promise<MemoryRecord> {
    await this.mutate((snapshot) => applyTransaction(snapshot, tx));
    return tx.next;
  }

  async setStatus(tx: StatusTransaction): Promise<MemoryRecord> {
    await this.mutate((snapshot) => applyTransaction(snapshot, tx));
    return tx.record;
  }

  async purgeLineage(lineageId: LineageId): Promise<void> {
    await this.mutate((snapshot) => snapshot.filter((r) => r.lineageId !== lineageId));
  }

  async get(id: MemoryId): Promise<MemoryRecord | null> {
    const db = await this.database();
    return ((await db.get(STORE, id)) as MemoryRecord | undefined) ?? null;
  }

  async lineage(lineageId: LineageId): Promise<MemoryRecord[]> {
    const db = await this.database();
    const records = (await db.getAllFromIndex(STORE, "lineageId", lineageId)) as MemoryRecord[];
    return records.sort(
      (a, b) => (a.revision ?? 0) - (b.revision ?? 0) || (a.id < b.id ? -1 : 1),
    );
  }

  async list(query: MemoryQuery): Promise<{ items: MemoryRecord[]; nextCursor?: string }> {
    return listSnapshot(await this.snapshot(), query);
  }

  async recall(query: MemoryQuery): Promise<RecalledMemory[]> {
    return recallSnapshot(await this.snapshot(), query);
  }

  async exportAll(): Promise<MemoryArchive> {
    return archiveOf(await this.snapshot(), this.clock());
  }

  async replaceAll(records: MemoryRecord[]): Promise<void> {
    assertValid(records);
    await this.mutate(() => [...records]);
  }

  async mergeAll(records: MemoryRecord[]): Promise<ImportResult> {
    let result: ImportResult = { added: 0, updated: 0, skipped: 0, total: records.length };
    await this.mutate((snapshot) => {
      const merged = mergeSnapshot(snapshot, records);
      result = merged.result;
      return merged.next;
    });
    return result;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async stats(): Promise<MemoryStats> {
    return statsSnapshot(await this.snapshot());
  }
}
