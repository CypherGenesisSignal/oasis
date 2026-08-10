# Phase 1 — Trustworthy local memory core

Provider-neutral, local-first. No cloud sync, embeddings, automatic extraction, or MCP server in this phase — only interfaces that leave room for them.

## Memory record schema

```ts
type MemoryId = string;              // "mem_" + uuid, stable for the record's lifetime
type LineageId = string;             // stable across supersede chains

type MemoryType =
  | "fact" | "preference" | "decision" | "summary"
  | "entity" | "relationship" | "note" | "reference";

type MemoryScope =
  | { kind: "personal" }
  | { kind: "project"; projectId: string }
  | { kind: "conversation"; conversationId: string };

type MemoryStatus =
  | "pending"      // candidate proposed automatically; not authoritative
  | "active"       // authoritative
  | "superseded"   // replaced by a newer record in the same lineage
  | "rejected"     // candidate declined by the user
  | "deleted";     // soft-deleted, retained for undo/audit

type MemoryOrigin =
  | { kind: "user" }                                        // committed immediately
  | { kind: "model"; modelId: string; runtime: "local" | "cloud" | "unknown" }
  | { kind: "import"; fileName: string }
  | { kind: "system" };

type MemoryVisibility = "local-only" | "syncable" | "externally-shareable";

interface MemoryProvenance {
  origin: MemoryOrigin;
  capturedAt: string;          // ISO
  sourceExcerpt?: string;      // the text the memory came from
  sourceRef?: string;          // conversation/message/file pointer
  approvedBy?: "user";
  approvedAt?: string;
}

interface MemoryRecord {
  id: MemoryId;
  lineageId: LineageId;
  revision: number;            // 1-based within the lineage
  supersedesId?: MemoryId;     // previous record in the lineage
  supersededById?: MemoryId;   // set when this record is replaced

  title: string;               // short, human-scannable
  content: string;             // the memory body
  type: MemoryType;
  scope: MemoryScope;
  tags: string[];

  status: MemoryStatus;
  confidence: number;          // 0..1
  visibility: MemoryVisibility; // defaults to "local-only"

  provenance: MemoryProvenance;
  createdAt: string;
  updatedAt: string;
  lastRecalledAt?: string;
  recallCount: number;

  schemaVersion: number;
}
```

Invariants enforced in the domain layer, not the UI:

- At most one `active` record per `lineageId`.
- An update never mutates in place: it writes a new revision, links `supersedesId`/`supersededById`, and flips the previous record to `superseded`.
- `status: "pending"` records are excluded from authoritative recall results and are visually separated in the inspector.
- User-created memories are created directly as `active`; model-originated ones are created as `pending`.
- `visibility` defaults to `local-only`; changing it is an explicit, per-record user action.
- Delete is a soft delete (`deleted`) with a purge action for permanent removal.

## Adapter contract

Consumers depend only on this interface, never on the storage implementation.

```ts
interface MemoryQuery {
  text?: string;
  types?: MemoryType[];
  scopeKinds?: Array<MemoryScope["kind"]>;
  projectId?: string;
  conversationId?: string;
  statuses?: MemoryStatus[];
  tags?: string[];
  visibility?: MemoryVisibility[];
  minConfidence?: number;
  limit?: number;
  cursor?: string;
}

interface RecallExplanation {
  matchedOn: Array<"title" | "content" | "tag" | "type" | "scope">;
  matchedTerms: string[];
  score: number;
  reason: string;          // plain-language "why this was recalled"
}

interface RecalledMemory {
  record: MemoryRecord;
  explanation: RecallExplanation;
}

interface MemoryStoreAdapter {
  init(): Promise<void>;

  create(input: CreateMemoryInput): Promise<MemoryRecord>;      // user => active, model => pending
  update(id: MemoryId, patch: UpdateMemoryPatch): Promise<MemoryRecord>; // new revision
  approve(id: MemoryId): Promise<MemoryRecord>;                 // pending -> active
  reject(id: MemoryId, reason?: string): Promise<MemoryRecord>;
  softDelete(id: MemoryId): Promise<MemoryRecord>;
  restore(id: MemoryId): Promise<MemoryRecord>;
  purge(id: MemoryId): Promise<void>;

  get(id: MemoryId): Promise<MemoryRecord | null>;
  lineage(lineageId: LineageId): Promise<MemoryRecord[]>;
  list(query: MemoryQuery): Promise<{ items: MemoryRecord[]; nextCursor?: string }>;
  recall(query: MemoryQuery): Promise<RecalledMemory[]>;        // scored + explained

  exportAll(): Promise<MemoryArchive>;
  importArchive(archive: MemoryArchive, mode: "merge" | "replace"): Promise<ImportResult>;

  subscribe(listener: () => void): () => void;
  stats(): Promise<MemoryStats>;
}
```

`MemoryArchive` is `{ schemaVersion, exportedAt, records }` — a plain JSON document the user can save, read, and re-import. Import in `merge` mode is idempotent by `id`, and reconciles lineages so re-importing never produces two active records in one lineage.

Deliberate seams for later phases (declared, not implemented):

- `recall()` already returns scores and explanations, so an embedding-backed ranker can replace the lexical one behind the same signature.
- `visibility` and `MemoryArchive` are the hooks cloud sync will use.
- `MemoryOrigin` with `runtime: "local" | "cloud"` is what model adapters and an MCP adapter will populate; nothing in Phase 1 depends on those runtimes existing.

## Local persistence approach

- Source of truth is the browser's local storage layer via IndexedDB, accessed only inside the adapter implementation. No data leaves the device in Phase 1 — no server functions, no network calls, no backend.
- Records are stored in a single object store keyed by `id`, with secondary indexes on `lineageId`, `status`, `scope.kind`, `type`, and `updatedAt`.
- Writes go through a small transactional helper so create/update/supersede happen atomically and the one-active-per-lineage invariant cannot break on a partial write.
- Search in Phase 1 is lexical: normalized token matching over title, content, and tags, weighted by field, recency, and confidence. The explanation object is produced by the same pass that computes the score, so "why this was recalled" is real, not reconstructed.
- The store is hydrated on the client only; SSR renders an empty, non-mismatching shell and the inspector populates after hydration.
- Schema evolution is handled by `schemaVersion` plus a forward-migration step at `init()` and at import time.

## File and module structure

```text
src/lib/memory/
  types.ts               # record, scope, status, origin, archive, query types
  invariants.ts          # lineage/supersede/status rules, pure functions
  validation.ts          # zod schemas for records, inputs, archives
  ranking.ts             # lexical scoring + RecallExplanation construction
  adapter.ts             # MemoryStoreAdapter interface + shared errors
  indexeddb-adapter.ts   # local-first implementation of the adapter
  archive.ts             # export/import, merge reconciliation, migrations
  memory-store.ts        # adapter singleton + React subscription binding
  hooks.ts               # useMemories, useRecall, useMemoryMutations

src/components/memory/
  MemoryInspector.tsx    # page shell: filters + list + detail
  MemoryFilters.tsx      # search box, scope/type/status/visibility filters
  MemoryList.tsx         # results, pending-candidate section separated
  MemoryCard.tsx         # summary row with status/visibility badges
  MemoryDetail.tsx       # full record, provenance, lineage history
  MemoryEditor.tsx       # create + update form
  RecallExplanation.tsx  # renders why a memory matched
  PrivacyBadge.tsx       # local-only vs syncable vs externally-shareable
  ArchiveControls.tsx    # export / import with merge-or-replace choice

src/routes/index.tsx     # placeholder replaced by the memory inspector
```

Structure notes:

- Everything under `src/lib/memory` except `indexeddb-adapter.ts` is storage-agnostic and pure enough to test directly.
- Components import `hooks.ts` only; no component touches IndexedDB or the adapter implementation.
- No `src/server/`, server functions, or route API endpoints in this phase.
- Existing TanStack Start structure, root layout, and error boundaries are untouched; `src/routes/index.tsx` gains its own `head()` metadata for the inspector.

## Inspector experience

- Create a memory: title, content, type, scope, tags, confidence, visibility. Committed as `active` immediately because the origin is the user.
- Pending candidates render in their own reviewable section with approve/reject actions, so authoritative and proposed memory are never visually mixed.
- Search and filter across scope, type, status, tags, and visibility, with result counts.
- Each result can expand to show provenance (origin, captured time, source excerpt) and the recall explanation.
- Detail view shows the full lineage: every revision, what superseded what, and when.
- Edit produces a new revision; forget soft-deletes with restore, and purge permanently removes.
- Export downloads the complete archive as JSON; import accepts it back in merge or replace mode with a summary of what changed.
- A persistent indicator states that memories are stored only on this device, and any record marked beyond `local-only` is badged distinctly.

## Out of scope for Phase 1

Cloud sync, authentication, embeddings or semantic retrieval, automatic memory extraction from conversations, model adapters, and the MCP server. The types, adapter interface, visibility field, and archive format are shaped so each of those can be added without restructuring this phase.