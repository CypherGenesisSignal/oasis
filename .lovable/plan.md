# Phase 1 — Trustworthy local memory core

Provider-neutral, local-first. No cloud sync, auth, embeddings, automatic extraction, model integrations, MCP, or server-side persistence in this phase — only interfaces that leave room for them.

Build order is strict: domain types, validation, invariants, adapter contract, IndexedDB adapter, archive handling, lexical recall, and tests come first. The inspector is built against that finished contract.

## Layering and where authority lives

```text
UI  ->  memory service (domain policy)  ->  adapter contract  ->  IndexedDB adapter
```

- The **service layer** owns all trust and authority policy: user-originated memories become `active`, model-originated memories become `pending`, approvals resolve conflicts, forget/purge semantics are applied.
- The **adapter** persists valid state transitions and enforces structural integrity. It never inspects origin to decide status. Given an invalid transition it raises a domain error rather than repairing it.
- The UI calls the service only. No component knows IndexedDB exists.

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
  | "pending"      // candidate; never authoritative, never recalled
  | "active"       // authoritative
  | "superseded"   // replaced by a newer revision in the same lineage
  | "rejected"     // candidate declined
  | "forgotten";   // soft-deleted: excluded from recall, retained for undo/audit

type MemoryOrigin =
  | { kind: "user" }
  | { kind: "model"; modelId: string; runtime: "local" | "cloud" | "unknown" }
  | { kind: "import"; fileName: string }
  | { kind: "system" };

type MemoryVisibility = "local-only" | "syncable" | "externally-shareable";
```

### Provenance: immutable origin plus an append-only event log

```ts
type ProvenanceAction =
  | "captured"
  | "edited"
  | "approved"
  | "rejected"
  | "forgotten"
  | "restored"
  | "imported";

interface ProvenanceEntry {
  origin: MemoryOrigin;
  recordedAt: string;          // ISO
  action: ProvenanceAction;
  sourceExcerpt?: string;      // verbatim text this memory came from
  sourceRef?: string;          // conversation/message/file pointer
  note?: string;
}

interface MemoryProvenance {
  originating: ProvenanceEntry;  // the ORIGINAL source; copied forward, never rewritten
  events: ProvenanceEntry[];     // append-only, chronologically ordered
}
```

`originating` is immutable for the life of a lineage. `events` is append-only: every lifecycle event on a record — approval, rejection, forget, restore, import — appends an entry and rewrites nothing. Creating a new revision copies `originating` forward, leaves the prior revision's event log untouched (its history is preserved through the lineage itself), and starts the new revision's `events` with the single entry describing the event that created it. Purge removes the lineage entirely and therefore requires no surviving provenance entry inside it.

The inspector renders "what it says" and "where it came from" as separate, non-competing regions, with the originating source shown distinctly from the per-record event log and the lineage timeline.

### Confidence is split, not overloaded

Two separate, precisely-defined values:

- `sourceConfidence: number (0..1)` — **stored**. How much the recorded claim is trusted given its source. A user-entered memory is *authoritative* (it is `active`) but that does not make it machine-certain; user entries default to a high-but-not-1.0 value and the user may set it explicitly. Model-proposed candidates carry the proposing model's stated confidence, or a conservative default.
- `retrievalScore: number` — **computed at recall time, never stored on the record**. How well the record matched a given query. It lives on `RecalledMemory`, alongside the explanation.

Model confidence is not a third stored field in Phase 1; it enters as the `sourceConfidence` of a model-originated candidate and is attributable through `provenance.originating.origin`. Authority is carried by `status`, never by either number.

```ts
interface MemoryRecord {
  id: MemoryId;
  lineageId: LineageId;
  // authoritative lineage position — assigned only when the record enters the
  // authoritative chain. Always undefined while status is "pending".
  revision?: number;           // 1-based within the lineage
  supersedesId?: MemoryId;     // authoritative link; never set on a pending candidate
  supersededById?: MemoryId;   // authoritative link; never set on a pending candidate

  // candidate intent — only meaningful while status is "pending"
  proposedAgainstId?: MemoryId;

  title: string;
  content: string;
  type: MemoryType;
  scope: MemoryScope;
  tags: string[];

  status: MemoryStatus;
  sourceConfidence: number;
  visibility: MemoryVisibility;   // defaults to "local-only"

  provenance: MemoryProvenance;
  createdAt: string;
  updatedAt: string;
  forgottenAt?: string;

  schemaVersion: number;
}
```

`lastRecalledAt` and `recallCount` are deliberately absent. Recall is a pure read in Phase 1: querying memory never mutates the archive. If recall telemetry is wanted later it goes in a separate usage-metadata store that is not authoritative memory content, is not an input to ranking, cannot affect deterministic recall, and can be discarded independently.

## Status transitions

Statuses change only through this finite state machine, defined in `transitions.ts` and tested directly:

```text
pending    -> active       approval
pending    -> rejected     rejection
active     -> superseded   revision / supersede
active     -> forgotten    forget
forgotten  -> active       restore, only when the lineage has no active record
```

Every other transition — including anything out of `superseded` or `rejected`, and any self-transition — fails with a domain `MemoryTransitionError` naming the from/to pair. Creating a new active revision during an update is the **creation of a new record**, not a transition of an existing one; the prior record's `active -> superseded` move is the only transition that update performs.

## Pending candidates vs the authoritative chain

A `pending` candidate is a proposal, not a revision. It never participates in authoritative lineage links:

- `revision`, `supersedesId`, and `supersededById` are all unset while `status` is `pending`.
- `proposedAgainstId` names the `active` record the candidate proposes to replace (absent when the candidate proposes a brand-new memory in a fresh lineage).
- The targeted active record is left completely unchanged — no `supersededById`, no status change, no provenance event — until approval.

Multiple pending candidates may target the same active record. They are competing proposals, they consume no authoritative revision numbers, and approving one does not implicitly reject the others (the inspector offers rejecting the rest as an explicit follow-up action).

## Invariants

Enforced in `invariants.ts` (pure predicates) and applied by the service and adapter transactions:

1. At most one `active` record per `lineageId`, at every observable point in time.
2. Authoritative `revision` values within a lineage are contiguous starting at 1, with no duplicates. Pending candidates hold no revision number and are excluded from this check.
3. `supersedesId`/`supersededById` are symmetric and reference records in the same lineage; neither appears on a `pending` record.
4. Every status change is a permitted edge of the state machine above.
5. `forgotten`, `rejected`, `superseded`, and `pending` records never appear in recall results.
6. `originating` provenance is immutable across a lineage, and each record's `events` list is append-only and chronologically ordered.
7. `visibility` defaults to `local-only`; widening it is an explicit per-record user action.
8. `proposedAgainstId` is set only on `pending` records and must reference a record in the same lineage.

## Forget vs purge

Explicit and distinct at the consumer level:

- **Forget** — sets `status: "forgotten"` and `forgottenAt`. The memory **immediately stops participating in recall** and stops being authoritative; if it was the lineage's active record, the lineage has no active record afterward. It remains visible in the inspector under an explicit "forgotten" filter for undo and audit. `restore()` returns it to `active` only when the lineage still has no active record; otherwise it raises a conflict.
- **Purge** — permanent physical removal of an **entire lineage**, never of an individual revision. Irreversible, confirmed in the UI, and never implied by forget.

Purge is lineage-scoped because removing one revision from a `1 -> 2 -> 3` chain cannot preserve contiguous revisions, symmetric links, and referential integrity without rewriting history or lineage identity. Revisions are never renumbered, supersede history is never rewritten, and lineage history is never silently repaired after deletion. A forgotten revision stays retained for undo and audit until its whole lineage is purged. Single-revision physical deletion for privacy/compliance is out of scope and would need explicit redaction/tombstone semantics rather than a weakening of these invariants.

Both are covered by dedicated tests asserting recall exclusion is immediate.


## Atomic lineage transactions

Update, approve, forget, restore, and purge each run as a **single transaction** in the adapter over all affected records. An update writes the new revision, flips the previous active record to `superseded`, sets both lineage links, and validates the one-active invariant inside the same transaction. A failure anywhere rolls the whole thing back. There is no observable state with zero or two active revisions caused by a partial write, and reads never see a half-applied lineage.

## Approval conflict policy

Approving a `pending` candidate whose lineage already has an `active` record is never resolved silently.

```ts
type ApprovalIntent =
  | { mode: "strict" }        // default
  | { mode: "supersede" };    // intentionally replace the current active record

class MemoryConflictError extends Error {
  code: "LINEAGE_ALREADY_ACTIVE" | "CANDIDATE_BASE_STALE";
  lineageId: LineageId;
  activeId?: MemoryId;        // the lineage's current active record
  expectedBaseId?: MemoryId;  // the candidate's proposedAgainstId
  candidateId: MemoryId;
}
```

- **strict** (default) with an existing active record raises `LINEAGE_ALREADY_ACTIVE`. The UI surfaces a side-by-side comparison and the user chooses supersede or reject.
- **supersede** runs one atomic transaction that: validates `proposedAgainstId` still identifies the lineage's current active record; assigns the candidate its authoritative `revision` (next in the chain); transitions the prior active record to `superseded`; establishes `supersedesId`/`supersededById` in both directions; transitions the candidate to `active`; and appends an `approved` provenance event. Either all of it lands or none of it does.
- If the active record changed after the candidate was proposed, approval raises `CANDIDATE_BASE_STALE` rather than silently rebasing onto the new base. Resolution is an explicit user action: re-propose against the current active record, or reject.

Two authoritative memories are unreachable by construction.

## Adapter contract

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
  minSourceConfidence?: number;
  limit?: number;
  cursor?: string;
}

interface RecallExplanation {
  matchedOn: Array<"title" | "content" | "tag" | "type" | "scope">;
  matchedTerms: string[];
  fieldWeights: Record<string, number>;
  reason: string;                 // plain-language "why this was recalled"
}

interface RecalledMemory {
  record: MemoryRecord;
  retrievalScore: number;
  explanation: RecallExplanation;
}

interface MemoryStoreAdapter {
  init(): Promise<void>;

  // structural persistence only — no origin-based policy
  putNewLineage(record: MemoryRecord): Promise<MemoryRecord>;
  commitRevision(tx: RevisionTransaction): Promise<MemoryRecord>;   // atomic
  setStatus(tx: StatusTransaction): Promise<MemoryRecord>;          // atomic
  purgeLineage(lineageId: LineageId): Promise<void>;

  get(id: MemoryId): Promise<MemoryRecord | null>;
  lineage(lineageId: LineageId): Promise<MemoryRecord[]>;
  list(query: MemoryQuery): Promise<{ items: MemoryRecord[]; nextCursor?: string }>;
  recall(query: MemoryQuery): Promise<RecalledMemory[]>;

  exportAll(): Promise<MemoryArchive>;
  replaceAll(records: MemoryRecord[]): Promise<void>;   // atomic swap
  mergeAll(records: MemoryRecord[]): Promise<ImportResult>;

  subscribe(listener: () => void): () => void;
  stats(): Promise<MemoryStats>;
}
```

The **service layer** (`memory-service.ts`) exposes the consumer-facing API — `createUserMemory`, `proposeCandidate`, `updateMemory`, `approveCandidate`, `rejectCandidate`, `forget`, `restore`, `purgeLineage`, `search`, `recall`, `exportArchive`, `importArchive` — and is the only place origin-to-status policy exists. `recall()` and `search()` perform no writes.

Seams for later phases, declared but unimplemented: `recall()` already returns scores and explanations so a semantic ranker can replace the lexical one behind the same signature; `visibility` and the archive format are the hooks for sync; `MemoryOrigin.runtime` is what model and MCP adapters will populate.

## Deterministic recall

Recall is a read-only operation and produces no writes of any kind. Given the same store contents, query, and ranking implementation, results and explanations are identical:

- Candidate records are collected from IndexedDB and then **sorted explicitly** — never returned in iteration order.
- Scoring is pure and integer-stable: normalized token matching over title, content, and tags with fixed field weights, a bounded recency term derived from stored timestamps, and `sourceConfidence`. No `Date.now()` inside scoring — the query carries an evaluation timestamp.
- Tie-breaking is a fixed cascade: `retrievalScore` desc, then `updatedAt` desc, then `createdAt` desc, then `lineageId` lexicographic, then `id` lexicographic. Total and stable.
- Explanations are produced by the same pass that computes the score.

## Archive integrity and import safety

```ts
interface MemoryArchive {
  schemaVersion: number;
  exportedAt: string;
  records: MemoryRecord[];
}
```

Import is a strict pipeline that touches nothing live until it fully succeeds:

1. **Parse and validate shape** — zod schema over the archive and every record.
2. **Validate schema version** — accept known versions, migrate forward in memory, reject unknown/newer.
3. **Validate identity** — well-formed unique IDs, no duplicate `id`, records grouped by `lineageId`.
4. **Validate lineage** — contiguous authoritative revisions from 1, symmetric supersede links, no cycles, no dangling references; pending candidates carry no revision or supersede links and any `proposedAgainstId` resolves within the same lineage.
5. **Validate status** — at most one `active` per lineage; statuses consistent with links.
6. **Validate provenance** — `originating` present and well-formed, `events` non-empty, chronologically ordered, and using only defined actions; an incoming record whose `originating` differs from the existing record with the same `id` is rejected rather than rewritten.
7. **Reconcile** — merge mode is idempotent by `id` and resolves incoming lineages against existing ones without ever producing two active records; replace mode builds the complete target set.
8. **Commit** — a single atomic write. For replace, the existing store is swapped out only after the incoming set has completely validated and migrated; validation failure leaves the live store unmodified.

Any failure returns a structured `ImportValidationError` listing every problem found, and mutates nothing. The UI shows a pre-commit diff summary (added / updated / skipped / conflicting).

## File and module structure

```text
src/lib/memory/
  types.ts                 # records, scope, status, origin, provenance, archive, query
  invariants.ts            # pure lineage/status/authority predicates
  validation.ts            # zod schemas for records, inputs, archives
  transitions.ts           # status state machine + permitted-edge checks
  errors.ts                # MemoryConflictError, MemoryTransitionError, ImportValidationError
  transactions.ts          # RevisionTransaction / StatusTransaction builders
  ranking.ts               # deterministic lexical scoring + explanations
  adapter.ts               # MemoryStoreAdapter interface
  indexeddb-adapter.ts     # local-first implementation, atomic transactions
  memory-adapter-inmemory.ts # test double implementing the same contract
  archive.ts               # export, validation pipeline, migration, merge/replace
  memory-service.ts        # authority policy, consumer-facing API
  memory-store.ts          # service singleton + subscription binding
  hooks.ts                 # useMemories, useRecall, useMemoryMutations

src/lib/memory/__tests__/
  invariants.test.ts
  service-lifecycle.test.ts
  approval-conflict.test.ts
  forget-purge.test.ts
  lineage-integrity.test.ts
  recall-determinism.test.ts
  archive.test.ts

src/components/memory/
  MemoryInspector.tsx      # page shell: filters + list + detail
  MemoryFilters.tsx
  MemoryList.tsx
  PendingReviewPanel.tsx   # candidates, approve/reject, conflict resolution
  MemoryCard.tsx
  MemoryDetail.tsx         # separates "what it says" from "where it came from"
  ProvenancePanel.tsx      # originating source + per-revision events
  LineageTimeline.tsx
  MemoryEditor.tsx
  RecallExplanationView.tsx
  PrivacyBadge.tsx
  ArchiveControls.tsx      # export / import with validation report

src/routes/index.tsx       # placeholder replaced by the memory inspector
```

## Tests to write before substantial UI

Run against both the in-memory double and the IndexedDB adapter through the same contract:

- create user memory (immediately active) and propose model candidate (pending)
- update creates a new revision, supersedes the prior active, links both directions
- the transition state machine: every permitted edge succeeds, every other pair raises `MemoryTransitionError`
- pending candidates hold no revision or supersede links, and proposing one leaves the targeted active record byte-for-byte unchanged
- multiple pending candidates may target the same active record without consuming revision numbers
- conflicting approval: strict mode raises `LINEAGE_ALREADY_ACTIVE`; supersede mode replaces atomically
- stale approval: when the active record changed after the candidate was proposed, approval raises `CANDIDATE_BASE_STALE` and mutates nothing
- forget removes the record from recall immediately; restore returns it, and conflicts when the lineage re-activated
- `purgeLineage` permanently removes the whole lineage; no API path physically deletes a single revision
- lineage integrity: one active per lineage, contiguous revisions, symmetric links, after every operation
- provenance: `originating` unchanged across edits and lifecycle events; `events` is append-only, ordered, and never rewritten; each lifecycle transition appends exactly one entry
- archive round-trip: export then import reproduces the same record set and lineage state (archive-level metadata such as `exportedAt` may legitimately differ; the document need not be byte-identical)
- merge import is idempotent when applied twice
- malformed archive (bad version, duplicate ids, broken lineage, two actives, dangling links) fails and leaves the store unmodified
- replace import validation failure leaves the existing store intact
- recall determinism: identical inputs produce identical ordering and explanations, including under tie conditions

## Inspector experience

Built after the contract is done and tested, against the service API only.

- Create: title, content, type, scope, tags, source confidence, visibility — committed as `active` because the origin is the user.
- Pending candidates live in their own review panel, never mixed into authoritative results, with approve / reject and explicit conflict resolution.
- Search and filter across scope, type, status, tags, and visibility, with counts.
- Every result can expand into detail: the memory content, a clearly separated provenance panel (originating source, excerpt, per-revision events), the lineage timeline, and the recall explanation.
- Edit produces a new revision; forget removes it from recall with undo; purging a whole lineage is a separate, confirmed, permanent action.
- Export downloads the complete archive; import shows a validation report and a pre-commit diff before anything changes.
- A persistent indicator states that memories are stored only on this device, and any record marked beyond `local-only` is badged distinctly.

## Out of scope for Phase 1

Cloud sync, authentication, embeddings or semantic retrieval, automatic memory extraction, model adapters, MCP, and any server-side persistence. The types, service/adapter split, visibility field, and archive format are shaped so each can be added without restructuring this phase.