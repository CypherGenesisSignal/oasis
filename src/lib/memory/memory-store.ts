import { IndexedDbMemoryAdapter } from "./indexeddb-adapter";
import { InMemoryMemoryAdapter } from "./memory-adapter-inmemory";
import { MemoryService } from "./memory-service";

let service: MemoryService | null = null;

/**
 * Browser: IndexedDB (local-first, nothing leaves the device).
 * Server render: an empty in-memory store so SSR never touches storage.
 */
export function getMemoryService(): MemoryService {
  if (service) return service;
  const isBrowser = typeof window !== "undefined" && typeof indexedDB !== "undefined";
  service = new MemoryService(
    isBrowser ? new IndexedDbMemoryAdapter() : new InMemoryMemoryAdapter(),
  );
  return service;
}
