/**
 * Phase 1 — local-first memory pool domain types.
 *
 * Nothing here knows about IndexedDB, React, or any model provider.
 */

export const MEMORY_SCHEMA_VERSION = 1;

export type MemoryId = string; // "mem_" + uuid — stable for the record's lifetime
export type LineageId = string; // "lin_" + uuid — stable across supersede chains

export const MEMORY_TYPES = [
  "fact",
  "preference",
  "decision",
  "summary",
  "entity",
  "relationship",
  "note",
  "reference",
] as const;
export type MemoryType = (typeof MEMORY_TYPES)[number];

export type MemoryScope =
  | { kind: "personal" }
  | { kind: "project"; projectId: string }
  | { kind: "conversation"; conversationId: string };

export type MemoryScopeKind = MemoryScope["kind"];

export const MEMORY_STATUSES = [
  "pending",
  "active",
  "superseded",
  "rejected",
  "forgotten",
] as const;
export type MemoryStatus = (typeof MEMORY_STATUSES)[number];

export type ModelRuntime = "local" | "cloud" | "unknown";

export type MemoryOrigin =
  | { kind: "user" }
  | { kind: "model"; modelId: string; runtime: ModelRuntime }
  | { kind: "import"; fileName: string }
  | { kind: "system" };

export type MemoryOriginKind = MemoryOrigin["kind"];

export const MEMORY_VISIBILITIES = [
  "local-only",
  "syncable",
  "externally-shareable",
] as const;
export type MemoryVisibility = (typeof MEMORY_VISIBILITIES)[number];

export const PROVENANCE_ACTIONS = [
  "captured",
  "edited",
  "approved",
  "rejected",
  "forgotten",
  "restored",
  "imported",
] as const;
export type ProvenanceAction = (typeof PROVENANCE_ACTIONS)[number];

export interface ProvenanceEntry {
  origin: MemoryOrigin;
  recordedAt: string; // ISO
  action: ProvenanceAction;
  sourceExcerpt?: string;
  sourceRef?: string;
  note?: string;
}

export interface MemoryProvenance {
  /** The ORIGINAL source of the lineage. Copied forward, never rewritten. */
  originating: ProvenanceEntry;
  /** Append-only, chronologically ordered. */
  events: ProvenanceEntry[];
}

export interface MemoryRecord {
  id: MemoryId;
  lineageId: LineageId;

  /** Authoritative lineage position. Always undefined while status is "pending". */
  revision?: number;
  supersedesId?: MemoryId;
  supersededById?: MemoryId;

  /** Candidate intent — only meaningful while status is "pending". */
  proposedAgainstId?: MemoryId;

  title: string;
  content: string;
  type: MemoryType;
  scope: MemoryScope;
  tags: string[];

  status: MemoryStatus;
  /** 0..1 — trust in the claim given its source. Never an authority signal. */
  sourceConfidence: number;
  visibility: MemoryVisibility;

  provenance: MemoryProvenance;
  createdAt: string;
  updatedAt: string;
  forgottenAt?: string;

  schemaVersion: number;
}

export interface MemoryQuery {
  text?: string;
  types?: MemoryType[];
  scopeKinds?: MemoryScopeKind[];
  projectId?: string;
  conversationId?: string;
  statuses?: MemoryStatus[];
  tags?: string[];
  visibility?: MemoryVisibility[];
  minSourceConfidence?: number;
  limit?: number;
  cursor?: string;
  /** Recall carries its own clock so scoring stays pure and deterministic. */
  evaluatedAt?: string;
}

export type RecallMatchField = "title" | "content" | "tag" | "type" | "scope";

export interface RecallExplanation {
  matchedOn: RecallMatchField[];
  matchedTerms: string[];
  fieldWeights: Record<string, number>;
  reason: string;
}

export interface RecalledMemory {
  record: MemoryRecord;
  /** Computed at recall time. Never stored on the record. */
  retrievalScore: number;
  explanation: RecallExplanation;
}

export interface MemoryArchive {
  schemaVersion: number;
  exportedAt: string;
  records: MemoryRecord[];
}

export interface MemoryStats {
  total: number;
  byStatus: Record<MemoryStatus, number>;
  byType: Record<MemoryType, number>;
  byVisibility: Record<MemoryVisibility, number>;
  lineages: number;
}

export interface ImportResult {
  added: number;
  updated: number;
  skipped: number;
  total: number;
}
