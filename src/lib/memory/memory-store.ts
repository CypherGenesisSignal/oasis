import { IndexedDbMemoryAdapter } from "./indexeddb-adapter";
import { InMemoryMemoryAdapter } from "./memory-adapter-inmemory";
import { MemoryService } from "./memory-service";
import { currentPoolMode } from "../oasis/pool-mode";
import { RemoteMemoryService } from "../oasis/remote-service";

let service: MemoryService | null = null;
let remote: RemoteMemoryService | null = null;

/**
 * Browser: IndexedDB (local-first, nothing leaves the device).
 * Server render: an empty in-memory store so SSR never touches storage.
 */
export function getMemoryService(): MemoryService {
  if (typeof window !== "undefined" && currentPoolMode() === "shared") {
    remote ??= new RemoteMemoryService();
    return remote;
  }
  if (service) return service;
  const isBrowser = typeof window !== "undefined" && typeof indexedDB !== "undefined";
  service = new MemoryService(
    isBrowser ? new IndexedDbMemoryAdapter() : new InMemoryMemoryAdapter(),
  );
  return service;
}
