import type { MemoryStoreAdapter } from "./adapter";
import { validateArchive, type ImportDiff, type ImportMode } from "./archive";
import { MemoryConflictError, MemoryNotFoundError } from "./errors";
import { activeRecordOf, nextRevisionNumber } from "./invariants";
import { assertTransition } from "./transitions";
import { revisionTx, statusTx } from "./transactions";
import {
  MEMORY_SCHEMA_VERSION,
  type LineageId,
  type MemoryArchive,
  type MemoryId,
  type MemoryOrigin,
  type MemoryProvenance,
  type MemoryQuery,
  type MemoryRecord,
  type MemoryStats,
  type ProvenanceAction,
  type ProvenanceEntry,
  type RecalledMemory,
} from "./types";
import {
  candidateDraftSchema,
  memoryDraftSchema,
  memoryEditSchema,
  type MemoryDraftInput,
} from "./validation";

export type ApprovalIntent = { mode: "strict" } | { mode: "supersede" };

export interface SourceRef {
  sourceExcerpt?: string;
  sourceRef?: string;
  note?: string;
}

export interface MemoryServiceOptions {
  now?: () => string;
  newId?: () => string;
}

function randomId(prefix: string): string {
  const uuid =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return `${prefix}_${uuid.replace(/[^A-Za-z0-9_-]/g, "")}`;
}

function entry(
  origin: MemoryOrigin,
  action: ProvenanceAction,
  recordedAt: string,
  source?: SourceRef,
): ProvenanceEntry {
  return {
    origin,
    action,
    recordedAt,
    ...(source?.sourceExcerpt !== undefined ? { sourceExcerpt: source.sourceExcerpt } : {}),
    ...(source?.sourceRef !== undefined ? { sourceRef: source.sourceRef } : {}),
    ...(source?.note !== undefined ? { note: source.note } : {}),
  };
}

type EditPatch = Partial<
  Pick<
    MemoryRecord,
    "title" | "content" | "type" | "scope" | "tags" | "sourceConfidence" | "visibility"
  >
>;

/** exactOptionalPropertyTypes: an absent field must be absent, not `undefined`. */
function stripUndefined(value: object): EditPatch {
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined),
  ) as EditPatch;
}

/** Append-only: the existing log is copied, never rewritten. */
function append(provenance: MemoryProvenance, event: ProvenanceEntry): MemoryProvenance {
  return {
    originating: provenance.originating,
    events: [...provenance.events, event],
  };
}

/**
 * The only place origin-to-status authority policy lives.
 *
 * user origin  -> active (authoritative)
 * model origin -> pending (candidate)
 */
export class MemoryService {
  private adapter: MemoryStoreAdapter;
  private now: () => string;
  private newId: () => string;

  constructor(adapter: MemoryStoreAdapter, options: MemoryServiceOptions = {}) {
    this.adapter = adapter;
    this.now = options.now ?? (() => new Date().toISOString());
    this.newId = options.newId ?? (() => randomId("mem"));
  }

  async init(): Promise<void> {
    await this.adapter.init();
  }

  subscribe(listener: () => void): () => void {
    return this.adapter.subscribe(listener);
  }

  // ---------------------------------------------------------------- creation

  async createUserMemory(input: MemoryDraftInput, source?: SourceRef): Promise<MemoryRecord> {
    const draft = memoryDraftSchema.parse(input);
    const at = this.now();
    const origin: MemoryOrigin = { kind: "user" };
    const captured = entry(origin, "captured", at, source);

    const record: MemoryRecord = {
      id: this.newId(),
      lineageId: randomId("lin"),
      revision: 1,
      ...draft,
      status: "active", // policy: user-originated memories are authoritative
      provenance: { originating: captured, events: [captured] },
      createdAt: at,
      updatedAt: at,
      schemaVersion: MEMORY_SCHEMA_VERSION,
    };

    return this.adapter.putNewLineage(record);
  }

  /** Model-proposed memory. Always pending; never touches the record it targets. */
  async proposeCandidate(
    input: MemoryDraftInput,
    origin: MemoryOrigin,
    options: { proposedAgainstId?: MemoryId } & SourceRef = {},
  ): Promise<MemoryRecord> {
    const draft = candidateDraftSchema.parse(input);
    const at = this.now();
    const captured = entry(origin, "captured", at, options);

    let lineageId = randomId("lin");
    let originating = captured;
    if (options.proposedAgainstId) {
      const base = await this.require(options.proposedAgainstId);
      if (base.status !== "active") {
        throw new MemoryConflictError({
          code: "CANDIDATE_BASE_STALE",
          lineageId: base.lineageId,
          expectedBaseId: base.id,
        });
      }
      lineageId = base.lineageId;
      originating = base.provenance.originating; // lineage origin is immutable
    }

    const record: MemoryRecord = {
      id: this.newId(),
      lineageId,
      ...draft,
      ...(options.proposedAgainstId ? { proposedAgainstId: options.proposedAgainstId } : {}),
      status: "pending", // policy: model/import-originated memories are candidates
      provenance: { originating, events: [captured] },
      createdAt: at,
      updatedAt: at,
      schemaVersion: MEMORY_SCHEMA_VERSION,
    };

    return this.adapter.putNewLineage(record);
  }

  // ---------------------------------------------------------------- revision

  /** A user edit: new authoritative revision, prior active superseded, atomically. */
  async updateMemory(
    id: MemoryId,
    edit: Parameters<typeof memoryEditSchema.parse>[0],
    source?: SourceRef,
  ): Promise<MemoryRecord> {
    const patch = stripUndefined(memoryEditSchema.parse(edit));
    const current = await this.require(id);
    if (current.status !== "active") {
      throw new MemoryConflictError({
        code: "LINEAGE_ALREADY_ACTIVE",
        lineageId: current.lineageId,
        message: `only the active record of a lineage can be revised (${id} is ${current.status})`,
      });
    }

    const at = this.now();
    const lineage = await this.adapter.lineage(current.lineageId);
    const origin: MemoryOrigin = { kind: "user" };
    const edited = entry(origin, "edited", at, source);
    const nextId = this.newId();

    const next: MemoryRecord = {
      ...current,
      ...patch,
      id: nextId,
      revision: nextRevisionNumber(lineage),
      supersedesId: current.id,
      status: "active",
      provenance: { originating: current.provenance.originating, events: [edited] },
      updatedAt: at,
    };
    delete next.supersededById;
    delete next.proposedAgainstId;

    const previous: MemoryRecord = {
      ...current,
      status: "superseded",
      supersededById: nextId,
      updatedAt: at,
    };

    await this.adapter.commitRevision(
      revisionTx({ lineageId: current.lineageId, next, previous }),
    );
    return next;
  }

  // ---------------------------------------------------------------- approval

  async approveCandidate(
    candidateId: MemoryId,
    intent: ApprovalIntent = { mode: "strict" },
    source?: SourceRef,
  ): Promise<MemoryRecord> {
    const candidate = await this.require(candidateId);
    assertTransition(candidate.id, candidate.status, "active");

    const lineage = await this.adapter.lineage(candidate.lineageId);
    const active = activeRecordOf(lineage);
    const at = this.now();
    const approved = entry({ kind: "user" }, "approved", at, source);

    if (!active) {
      if (candidate.proposedAgainstId) {
        // The base it was written against is no longer the active record.
        throw new MemoryConflictError({
          code: "CANDIDATE_BASE_STALE",
          lineageId: candidate.lineageId,
          expectedBaseId: candidate.proposedAgainstId,
          candidateId: candidate.id,
        });
      }
      const promoted: MemoryRecord = {
        ...candidate,
        status: "active",
        revision: nextRevisionNumber(lineage),
        provenance: append(candidate.provenance, approved),
        updatedAt: at,
      };
      delete promoted.proposedAgainstId;
      await this.adapter.setStatus(
        statusTx({ id: candidate.id, from: "pending", to: "active", record: promoted }),
      );
      return promoted;
    }

    if (intent.mode === "strict") {
      throw new MemoryConflictError({
        code: "LINEAGE_ALREADY_ACTIVE",
        lineageId: candidate.lineageId,
        activeId: active.id,
        ...(candidate.proposedAgainstId ? { expectedBaseId: candidate.proposedAgainstId } : {}),
        candidateId: candidate.id,
      });
    }

    if (candidate.proposedAgainstId && candidate.proposedAgainstId !== active.id) {
      throw new MemoryConflictError({
        code: "CANDIDATE_BASE_STALE",
        lineageId: candidate.lineageId,
        activeId: active.id,
        expectedBaseId: candidate.proposedAgainstId,
        candidateId: candidate.id,
      });
    }

    const promoted: MemoryRecord = {
      ...candidate,
      status: "active",
      revision: nextRevisionNumber(lineage),
      supersedesId: active.id,
      provenance: append(candidate.provenance, approved),
      updatedAt: at,
    };
    delete promoted.proposedAgainstId;

    const previous: MemoryRecord = {
      ...active,
      status: "superseded",
      supersededById: candidate.id,
      updatedAt: at,
    };

    await this.adapter.commitRevision(
      revisionTx({ lineageId: candidate.lineageId, next: promoted, previous }),
    );
    return promoted;
  }

  async rejectCandidate(candidateId: MemoryId, source?: SourceRef): Promise<MemoryRecord> {
    const candidate = await this.require(candidateId);
    assertTransition(candidate.id, candidate.status, "rejected");
    const at = this.now();
    const record: MemoryRecord = {
      ...candidate,
      status: "rejected",
      provenance: append(candidate.provenance, entry({ kind: "user" }, "rejected", at, source)),
      updatedAt: at,
    };
    delete record.proposedAgainstId;
    await this.adapter.setStatus(
      statusTx({ id: candidate.id, from: "pending", to: "rejected", record }),
    );
    return record;
  }

  // ------------------------------------------------------------ forget/purge

  /** Soft delete: immediately excluded from recall, retained for undo and audit. */
  async forget(id: MemoryId, source?: SourceRef): Promise<MemoryRecord> {
    const current = await this.require(id);
    assertTransition(current.id, current.status, "forgotten");
    const at = this.now();
    const record: MemoryRecord = {
      ...current,
      status: "forgotten",
      forgottenAt: at,
      provenance: append(current.provenance, entry({ kind: "user" }, "forgotten", at, source)),
      updatedAt: at,
    };
    await this.adapter.setStatus(
      statusTx({ id, from: current.status, to: "forgotten", record }),
    );
    return record;
  }

  async restore(id: MemoryId, source?: SourceRef): Promise<MemoryRecord> {
    const current = await this.require(id);
    assertTransition(current.id, current.status, "active");
    const lineage = await this.adapter.lineage(current.lineageId);
    const active = activeRecordOf(lineage);
    if (active) {
      throw new MemoryConflictError({
        code: "LINEAGE_HAS_ACTIVE_RECORD",
        lineageId: current.lineageId,
        activeId: active.id,
        candidateId: id,
      });
    }
    const at = this.now();
    const record: MemoryRecord = {
      ...current,
      status: "active",
      provenance: append(current.provenance, entry({ kind: "user" }, "restored", at, source)),
      updatedAt: at,
    };
    delete record.forgottenAt;
    await this.adapter.setStatus(
      statusTx({ id, from: "forgotten", to: "active", record }),
    );
    return record;
  }

  /**
   * Owner decision: mark every retained record of a lineage externally-shareable.
   *
   * External clients only ever see a lineage whose whole history is shareable, so
   * flipping the active revision alone is not enough. This is deliberately a
   * separate, explicit action because it exposes older revisions and candidates
   * too. Content, status, revision links and updatedAt are untouched, so sharing
   * never makes a memory rank as more recent; each changed record gets an
   * appended provenance event that carries the time of the decision.
   */
  async shareLineage(lineageId: LineageId, source?: SourceRef): Promise<MemoryRecord[]> {
    const lineage = await this.adapter.lineage(lineageId);
    if (lineage.length === 0) throw new MemoryNotFoundError(lineageId);
    const at = this.now();
    const shared = lineage
      .filter((record) => record.visibility !== "externally-shareable")
      .map((record): MemoryRecord => ({
        ...record,
        visibility: "externally-shareable",
        provenance: append(
          record.provenance,
          entry({ kind: "user" }, "edited", at, {
            ...source,
            note: "Whole history marked externally-shareable by the owner",
          }),
        ),
      }));
    if (shared.length > 0) await this.adapter.mergeAll(shared);
    return this.adapter.lineage(lineageId);
  }

  /** Permanent, irreversible, and always scoped to a whole lineage. */
  async purgeLineage(lineageId: LineageId): Promise<void> {
    await this.adapter.purgeLineage(lineageId);
  }

  // ----------------------------------------------------------------- reading

  async get(id: MemoryId): Promise<MemoryRecord | null> {
    return this.adapter.get(id);
  }

  async require(id: MemoryId): Promise<MemoryRecord> {
    const record = await this.adapter.get(id);
    if (!record) throw new MemoryNotFoundError(id);
    return record;
  }

  async lineage(lineageId: LineageId): Promise<MemoryRecord[]> {
    return this.adapter.lineage(lineageId);
  }

  /** Read-only. */
  async search(query: MemoryQuery = {}): Promise<MemoryRecord[]> {
    const { items } = await this.adapter.list(query);
    return items;
  }

  /** Read-only and deterministic: never writes, never mutates the archive. */
  async recall(query: MemoryQuery = {}): Promise<RecalledMemory[]> {
    return this.adapter.recall(query);
  }

  async stats(): Promise<MemoryStats> {
    return this.adapter.stats();
  }

  // ----------------------------------------------------------------- archive

  async exportArchive(): Promise<MemoryArchive> {
    return this.adapter.exportAll();
  }

  /** Validates fully before touching anything; failure leaves the store untouched. */
  async inspectArchive(raw: unknown, mode: ImportMode): Promise<ImportDiff> {
    const existing = (await this.adapter.exportAll()).records;
    return validateArchive(raw, existing, mode).diff;
  }

  async importArchive(raw: unknown, mode: ImportMode): Promise<ImportDiff> {
    const existing = (await this.adapter.exportAll()).records;
    const { records, diff } = validateArchive(raw, existing, mode);
    if (mode === "replace") await this.adapter.replaceAll(records);
    else await this.adapter.mergeAll(records);
    return diff;
  }
}
