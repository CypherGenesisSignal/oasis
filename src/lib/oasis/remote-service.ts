import { MemoryService, type ApprovalIntent, type SourceRef } from "../memory/memory-service";
import { InMemoryMemoryAdapter } from "../memory/memory-adapter-inmemory";
import { sharedOperation } from "./functions";
import type { Operation } from "./protocol";
import { noteOwnWrite } from "./pool-mode";

const WRITES: ReadonlySet<Operation> = new Set(["propose", "create", "revise", "approve", "reject", "forget", "restore", "share", "purge", "import"]);
import type { MemoryRecord, MemoryOrigin, MemoryQuery, MemoryStats, RecalledMemory, MemoryArchive } from "../memory/types";
import type { MemoryDraftInput } from "../memory/validation";
import type { ImportMode, ImportDiff } from "../memory/archive";

/** UI facade only: shared lifecycle policy always runs on the server. */
export class RemoteMemoryService extends MemoryService {
  constructor() { super(new InMemoryMemoryAdapter()); }
  private async call<T>(operation: Operation, payload?: unknown): Promise<T> {
    const response = await sharedOperation({ data: { operation, ...(payload !== undefined ? { payload } : {}) } });
    if (WRITES.has(operation)) noteOwnWrite(response.version);
    return response.result as T;
  }
  override async init() { await this.call("stats", {}); }
  override search(query: MemoryQuery = {}) { return this.call<MemoryRecord[]>("search", query); }
  override recall(query: MemoryQuery = {}) { return this.call<RecalledMemory[]>("recall", query); }
  override get(id: string) { return this.call<MemoryRecord | null>("get", { id }); }
  override lineage(id: string) { return this.call<MemoryRecord[]>("lineage", { id }); }
  override stats() { return this.call<MemoryStats>("stats", {}); }
  override createUserMemory(input: MemoryDraftInput, _source?: SourceRef) { return this.call<MemoryRecord>("create", input); }
  override proposeCandidate(input: MemoryDraftInput, origin: MemoryOrigin, options: { proposedAgainstId?: string } & SourceRef = {}) {
    return this.call<MemoryRecord>("propose", { draft: input, ...(origin.kind === "model" ? { modelId: origin.modelId, runtime: origin.runtime } : {}), ...(options.proposedAgainstId ? { proposedAgainstId: options.proposedAgainstId } : {}) });
  }
  override updateMemory(id: string, patch: unknown) { return this.call<MemoryRecord>("revise", { id, patch }); }
  override approveCandidate(id: string, intent: ApprovalIntent = { mode: "strict" }) { return this.call<MemoryRecord>("approve", { id, mode: intent.mode }); }
  override rejectCandidate(id: string) { return this.call<MemoryRecord>("reject", { id }); }
  override forget(id: string) { return this.call<MemoryRecord>("forget", { id }); }
  override restore(id: string) { return this.call<MemoryRecord>("restore", { id }); }
  override shareLineage(id: string) { return this.call<MemoryRecord[]>("share", { id }); }
  override async purgeLineage(id: string) { await this.call("purge", { id }); }
  override exportArchive() { return this.call<MemoryArchive>("export"); }
  override inspectArchive(raw: unknown, mode: ImportMode) { return this.call<ImportDiff>("inspect", { archive: raw, mode }); }
  override importArchive(raw: unknown, mode: ImportMode) { return this.call<ImportDiff>("import", { archive: raw, mode }); }
}