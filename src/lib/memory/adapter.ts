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

/**
 * Structural persistence only. The adapter never inspects origin to decide
 * status — all authority policy lives in the service layer above it.
 */
export interface MemoryStoreAdapter {
  init(): Promise<void>;

  putNewLineage(record: MemoryRecord): Promise<MemoryRecord>;
  commitRevision(tx: RevisionTransaction): Promise<MemoryRecord>;
  setStatus(tx: StatusTransaction): Promise<MemoryRecord>;
  purgeLineage(lineageId: LineageId): Promise<void>;

  get(id: MemoryId): Promise<MemoryRecord | null>;
  lineage(lineageId: LineageId): Promise<MemoryRecord[]>;
  list(query: MemoryQuery): Promise<{ items: MemoryRecord[]; nextCursor?: string }>;
  recall(query: MemoryQuery): Promise<RecalledMemory[]>;

  exportAll(): Promise<MemoryArchive>;
  replaceAll(records: MemoryRecord[]): Promise<void>;
  mergeAll(records: MemoryRecord[]): Promise<ImportResult>;

  subscribe(listener: () => void): () => void;
  stats(): Promise<MemoryStats>;
}
