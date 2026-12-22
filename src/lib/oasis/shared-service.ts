import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/integrations/supabase/types";
import { MemoryService } from "../memory/memory-service";
import { InMemoryMemoryAdapter } from "../memory/memory-adapter-inmemory";
import { memoryRecordSchema, memoryDraftSchema, candidateDraftSchema, memoryEditSchema, parseRecord, MODEL_DEFAULT_SOURCE_CONFIDENCE } from "../memory/validation";
import { MEMORY_TYPES, MEMORY_STATUSES, MEMORY_VISIBILITIES, type MemoryQuery, type MemoryRecord } from "../memory/types";
import { authorize, externallyReadable, permissionFor, assertMigrationSafe, OasisError, type Actor, type Operation } from "./protocol";

const snapshotSchema = z.object({ id: z.string(), version: z.number(), records: z.array(memoryRecordSchema), permissions: z.array(z.string()) });
const idSchema = z.object({ id: z.string().min(1).max(150) }).strict();
/** Every MemoryQuery field, so shared and local recall accept the same filters. */
const ownerQuerySchema = z.object({
  text: z.string().max(2000).optional(),
  limit: z.number().int().min(1).max(1000).optional(),
  types: z.array(z.enum(MEMORY_TYPES)).optional(),
  statuses: z.array(z.enum(MEMORY_STATUSES)).optional(),
  visibility: z.array(z.enum(MEMORY_VISIBILITIES)).optional(),
  scopeKinds: z.array(z.enum(["personal", "project", "conversation"])).optional(),
  projectId: z.string().min(1).max(200).optional(),
  conversationId: z.string().min(1).max(200).optional(),
  tags: z.array(z.string().min(1).max(60)).max(50).optional(),
  minSourceConfidence: z.number().min(0).max(1).optional(),
  cursor: z.string().max(150).optional(),
  evaluatedAt: z.string().max(40).refine((value) => !Number.isNaN(Date.parse(value)), { message: "must be an ISO date string" }).optional(),
}).strict();
/** After a commit only the touched record is re-read; the pool was validated on the way in. */
const committedSchema = z.object({ version: z.number(), records: z.array(z.object({ id: z.string() }).passthrough()) });

function jsonValue(value: unknown): Json { return JSON.parse(JSON.stringify(value)) as Json; }
function cleanQuery(payload: unknown): MemoryQuery {
  const query = ownerQuerySchema.parse(payload ?? {});
  return Object.fromEntries(Object.entries(query).filter(([, value]) => value !== undefined)) as MemoryQuery;
}
/** Guard errors raised by the database, mapped to what actually went wrong. */
const DATABASE_ERRORS: Record<string, { status: number; message?: string }> = {
  UNAUTHORIZED: { status: 401 },
  FORBIDDEN: { status: 403 },
  POOL_NOT_FOUND: { status: 404 },
  CONCURRENT_MODIFICATION: { status: 409, message: "The pool changed. Refresh and try again." },
  CANDIDATE_BASE_STALE: { status: 409 },
  LINEAGE_COLLISION: { status: 409 },
  LINEAGE_ALREADY_ACTIVE: { status: 409 },
  IMPORT_COLLISION: { status: 409 },
  POOL_TOO_LARGE: { status: 413, message: "The shared pool is at its size limit. Delete memories you no longer need." },
  // Rejected input, not a storage conflict.
  PROVENANCE_NOT_APPEND_ONLY: { status: 400 },
  IMMUTABLE_ORIGIN: { status: 400 },
  DUPLICATE_ID: { status: 400 },
  DUPLICATE_REVISION: { status: 400 },
  INVALID_LINEAGE_REFERENCE: { status: 400 },
  INVALID_RECORDS: { status: 400 },
  INVALID_RECORD: { status: 400 },
};
function databaseError(message: string): never {
  const code = Object.keys(DATABASE_ERRORS).find(c => message.includes(c)) ?? "STORAGE_ERROR";
  const known = DATABASE_ERRORS[code];
  throw new OasisError(code, known?.message ?? code, known?.status ?? 500);
}

/** A fresh request snapshot, governed by the existing core, committed with CAS. */
export async function executeShared(db: SupabaseClient<Database>, actor: Actor, operation: Operation, payload: unknown) {
  const { data, error } = await db.rpc("oasis_snapshot", { _permission: permissionFor(operation) });
  if (error) databaseError(error.message);
  // One validation pass per request: the schema here is the record schema.
  const parsed = snapshotSchema.parse(data);
  const snapshot = { ...parsed, records: parsed.records as MemoryRecord[] };
  authorize(actor, operation, snapshot.permissions);
  const adapter = new InMemoryMemoryAdapter({ seed: snapshot.records });
  const service = new MemoryService(adapter);
  const source = { sourceRef: actor.clientId ? `oauth:${actor.clientId}` : `owner:${actor.userId}` };
  const target = async (id: string) => {
    const record = await service.require(id);
    if (actor.clientId && !externallyReadable(record)) throw new OasisError("NOT_FOUND", "Approved memory not found.", 404);
    return record;
  };
  let result: unknown;
  let changed = false;
  let version = snapshot.version;
  switch (operation) {
    case "recall": {
      const query = cleanQuery(payload);
      // Recall is pure, so the caller supplies the clock. External clients always
      // get the server's; without one, every memory would score as brand new.
      const evaluatedAt = actor.clientId ? new Date().toISOString() : query.evaluatedAt ?? new Date().toISOString();
      const hits = await service.recall(actor.clientId ? { ...query, evaluatedAt, visibility: ["externally-shareable"] } : { ...query, evaluatedAt });
      result = hits; break;
    }
    case "search": result = await service.search(cleanQuery(payload)); break;
    case "get": result = await target(idSchema.parse(payload).id); break;
    case "lineage": {
      const { id } = idSchema.parse(payload);
      if (actor.clientId) {
        const record = await target(id);
        result = { recordId: record.id, lineageId: record.lineageId, revision: record.revision ?? null, provenance: record.provenance, revisions: (await service.lineage(record.lineageId)).map(r => ({ id: r.id, status: r.status, revision: r.revision ?? null, createdAt: r.createdAt, updatedAt: r.updatedAt })) };
      } else result = await service.lineage(id);
      break;
    }
    case "stats": result = await service.stats(); break;
    case "propose": {
      const input = z.object({ draft: candidateDraftSchema.strict(), proposedAgainstId: z.string().max(150).optional(), modelId: z.string().max(200).optional(), runtime: z.enum(["local", "cloud", "unknown"]).optional() }).strict().parse(payload);
      if (input.proposedAgainstId) await target(input.proposedAgainstId);
      if (actor.clientId && input.draft.visibility !== "externally-shareable") throw new OasisError("PRIVATE_VISIBILITY", "External proposals must be externally-shareable.");
      result = await service.proposeCandidate(input.draft, { kind: "model", modelId: actor.clientId ? `oauth:${actor.clientId}` : input.modelId ?? "owner-proposal", runtime: actor.clientId ? "unknown" : input.runtime ?? "unknown" }, { ...source, ...(input.proposedAgainstId ? { proposedAgainstId: input.proposedAgainstId } : {}) });
      changed = true; break;
    }
    case "create": result = await service.createUserMemory(memoryDraftSchema.strict().parse(payload), source); changed = true; break;
    case "revise": {
      const input = z.object({ id: z.string(), patch: memoryEditSchema }).strict().parse(payload);
      const base = await target(input.id);
      if (actor.clientId) {
        const patch = Object.fromEntries(Object.entries(input.patch).filter(([, value]) => value !== undefined));
        if (input.patch.visibility && input.patch.visibility !== "externally-shareable") throw new OasisError("PRIVATE_VISIBILITY", "External revisions must stay externally-shareable.");
        result = await service.proposeCandidate(memoryDraftSchema.parse({ ...base, ...patch, sourceConfidence: input.patch.sourceConfidence ?? MODEL_DEFAULT_SOURCE_CONFIDENCE, visibility: "externally-shareable" }), { kind: "model", modelId: `oauth:${actor.clientId}`, runtime: "unknown" }, { ...source, proposedAgainstId: base.id });
      } else result = await service.updateMemory(input.id, input.patch, source);
      changed = true; break;
    }
    case "approve": {
      const input = z.object({ id: z.string(), mode: z.enum(["strict", "supersede"]).default("strict") }).strict().parse(payload);
      result = await service.approveCandidate(input.id, { mode: input.mode }, source); changed = true; break;
    }
    case "reject": result = await service.rejectCandidate(idSchema.parse(payload).id, source); changed = true; break;
    case "forget": {
      const { id } = idSchema.parse(payload); await target(id);
      result = await service.forget(id, source); changed = true; break;
    }
    case "restore": result = await service.restore(idSchema.parse(payload).id, source); changed = true; break;
    case "share": result = await service.shareLineage(idSchema.parse(payload).id, source); changed = true; break;
    case "purge": await service.purgeLineage(idSchema.parse(payload).id); changed = true; result = { purged: true }; break;
    case "export": result = await service.exportArchive(); break;
    case "inspect": case "import": {
      const input = z.object({ archive: z.unknown(), mode: z.enum(["merge", "replace"]).default("merge"), migration: z.boolean().default(false), allowLocalOnly: z.boolean().default(false) }).strict().parse(payload);
      const diff = await service.inspectArchive(input.archive, input.mode);
      const rawRecords = z.object({ records: z.array(memoryRecordSchema) }).parse(input.archive).records.map(parseRecord);
      if (input.migration) {
        if (input.mode !== "merge") throw new OasisError("INVALID_MIGRATION", "Migration only merges complete histories.");
        assertMigrationSafe(rawRecords, snapshot.records);
        if (!input.allowLocalOnly && rawRecords.some(r => r.visibility === "local-only")) throw new OasisError("LOCAL_ONLY_CONFIRMATION", "Explicitly confirm uploading local-only memories.");
      }
      result = operation === "inspect" ? diff : await service.importArchive(input.archive, input.mode);
      changed = operation === "import"; break;
    }
  }
  if (changed) {
    const archive = await service.exportArchive();
    const committed = await db.rpc("oasis_commit", { _version: snapshot.version, _records: jsonValue(archive.records), _operation: operation });
    if (committed.error) databaseError(committed.error.message);
    const after = committedSchema.parse(committed.data);
    version = after.version;
    if (result && typeof result === "object" && "id" in result) {
      // Database normalizes trusted external attribution and timestamps.
      const stored = after.records.find(r => r.id === (result as { id: string }).id);
      if (stored) result = parseRecord(stored);
    }
  }
  return { poolId: snapshot.id, version, result: jsonValue(result ?? null) };
}