import { IndexedDbMemoryAdapter } from "../indexeddb-adapter";
import { InMemoryMemoryAdapter } from "../memory-adapter-inmemory";
import { MemoryService } from "../memory-service";
import type { MemoryStoreAdapter } from "../adapter";
import type { MemoryDraftInput } from "../validation";

let counter = 0;

/** Fixed clock + deterministic ids so every assertion is reproducible. */
export function makeClock(start = "2026-01-01T00:00:00.000Z") {
  let tick = 0;
  return () => new Date(Date.parse(start) + tick++ * 60_000).toISOString();
}

export function makeService(adapter: MemoryStoreAdapter, now = makeClock()): MemoryService {
  counter = 0;
  return new MemoryService(adapter, {
    now,
    newId: () => `mem_test${String(++counter).padStart(4, "0")}`,
  });
}

let dbSeq = 0;

export async function freshIndexedDb(): Promise<IndexedDbMemoryAdapter> {
  // @ts-expect-error fake-indexeddb ships types outside its "exports" map
  await import("fake-indexeddb/auto");
  const adapter = new IndexedDbMemoryAdapter({
    now: makeClock(),
    databaseName: `memory-pool-test-${++dbSeq}`,
  });
  await adapter.init();
  return adapter;
}

/** Runs a suite against both adapters through the identical contract. */
export const adapterFactories: Array<{
  name: string;
  create: () => Promise<MemoryStoreAdapter>;
}> = [
  { name: "in-memory", create: async () => new InMemoryMemoryAdapter({ now: makeClock() }) },
  { name: "indexeddb", create: async () => freshIndexedDb() },
];

export const draft = (overrides: Partial<MemoryDraftInput> = {}): MemoryDraftInput => ({
  title: "Prefers dark mode",
  content: "The user prefers a dark interface in all tools.",
  type: "preference",
  scope: { kind: "personal" },
  tags: ["ui", "theme"],
  sourceConfidence: 0.9,
  visibility: "local-only",
  ...overrides,
});
