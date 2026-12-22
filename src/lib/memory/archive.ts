import { ImportValidationError, type ImportProblem } from "./errors";
import { checkLineage, groupByLineage } from "./invariants";
import { MEMORY_SCHEMA_VERSION } from "./types";
import type { MemoryArchive, MemoryRecord } from "./types";
import { memoryArchiveSchema } from "./validation";

export type ImportMode = "merge" | "replace";

/**
 * Compares by value, not by the order keys happen to be written in. A record read
 * back from a file has its keys in schema order, a stored one in creation order;
 * they are still the same record.
 */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : inner,
  );
}
export const sameValue = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b);

export interface ImportDiff {
  mode: ImportMode;
  added: number;
  updated: number;
  skipped: number;
  removed: number;
  conflicting: number;
  total: number;
}

export interface ValidatedArchive {
  records: MemoryRecord[];
  diff: ImportDiff;
}

/**
 * Strict pipeline. Nothing live is touched until every stage passes; any
 * failure throws an ImportValidationError listing every problem found.
 */
export function validateArchive(
  raw: unknown,
  existing: MemoryRecord[],
  mode: ImportMode,
): ValidatedArchive {
  const problems: ImportProblem[] = [];

  // 1. shape
  const parsed = memoryArchiveSchema.safeParse(raw);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      problems.push({ path: issue.path.join(".") || "archive", message: issue.message });
    }
    throw new ImportValidationError(problems);
  }
  const archive = migrate(parsed.data as MemoryArchive, problems);
  if (problems.length > 0) throw new ImportValidationError(problems);

  // 3. identity
  const seen = new Set<string>();
  for (const record of archive.records) {
    if (seen.has(record.id))
      problems.push({ path: `records.${record.id}`, message: "duplicate record id" });
    seen.add(record.id);
  }

  // 4/5. lineage + status integrity
  for (const [lineageId, group] of groupByLineage(archive.records)) {
    for (const violation of checkLineage(lineageId, group)) {
      problems.push({ path: `lineage.${lineageId}`, message: violation });
    }
    for (const record of group) {
      if (record.proposedAgainstId && !group.some((r) => r.id === record.proposedAgainstId)) {
        problems.push({
          path: `records.${record.id}`,
          message: "proposedAgainstId does not resolve inside its lineage",
        });
      }
    }
  }

  // 6. provenance is never rewritten by an import
  const existingById = new Map(existing.map((r) => [r.id, r]));
  let conflicting = 0;
  for (const record of archive.records) {
    const current = existingById.get(record.id);
    if (!current) continue;
    if (!sameValue(current.provenance.originating, record.provenance.originating)) {
      conflicting += 1;
      problems.push({
        path: `records.${record.id}`,
        message: "originating provenance differs from the stored record; refusing to rewrite it",
      });
    }
    if (record.provenance.events.length < current.provenance.events.length) {
      conflicting += 1;
      problems.push({
        path: `records.${record.id}`,
        message: "incoming provenance event log is shorter than the stored one (not append-only)",
      });
    } else if (
      current.provenance.events.some(
        (event, index) => !sameValue(event, record.provenance.events[index]),
      )
    ) {
      // Same or greater length is not enough: every stored event must survive
      // unchanged, in place. Only appending is allowed.
      conflicting += 1;
      problems.push({
        path: `records.${record.id}`,
        message: "incoming provenance rewrites stored events (not append-only)",
      });
    }
  }

  if (problems.length > 0) throw new ImportValidationError(problems);

  // 7. reconcile — compute the target set without committing anything
  const diff = reconcile(archive.records, existing, mode, conflicting);

  if (mode === "merge") {
    const target = new Map(existing.map((r) => [r.id, r]));
    for (const record of archive.records) target.set(record.id, record);
    const merged = [...target.values()];
    for (const [lineageId, group] of groupByLineage(merged)) {
      for (const violation of checkLineage(lineageId, group)) {
        problems.push({ path: `merge.${lineageId}`, message: violation });
      }
    }
    if (problems.length > 0) throw new ImportValidationError(problems);
  }

  return { records: archive.records, diff };
}

function reconcile(
  incoming: MemoryRecord[],
  existing: MemoryRecord[],
  mode: ImportMode,
  conflicting: number,
): ImportDiff {
  const existingById = new Map(existing.map((r) => [r.id, r]));
  let added = 0;
  let updated = 0;
  let skipped = 0;

  for (const record of incoming) {
    const current = existingById.get(record.id);
    if (!current) added += 1;
    else if (sameValue(current, record)) skipped += 1;
    else updated += 1;
  }

  const incomingIds = new Set(incoming.map((r) => r.id));
  const removed = mode === "replace" ? existing.filter((r) => !incomingIds.has(r.id)).length : 0;

  return { mode, added, updated, skipped, removed, conflicting, total: incoming.length };
}

/** 2. schema version: accept known versions, migrate forward, reject newer. */
function migrate(archive: MemoryArchive, problems: ImportProblem[]): MemoryArchive {
  if (archive.schemaVersion > MEMORY_SCHEMA_VERSION) {
    problems.push({
      path: "schemaVersion",
      message: `archive version ${archive.schemaVersion} is newer than supported version ${MEMORY_SCHEMA_VERSION}`,
    });
    return archive;
  }
  if (archive.schemaVersion < 1) {
    problems.push({ path: "schemaVersion", message: "unknown archive version" });
    return archive;
  }
  return {
    ...archive,
    schemaVersion: MEMORY_SCHEMA_VERSION,
    records: archive.records.map((record) => ({
      ...record,
      schemaVersion: MEMORY_SCHEMA_VERSION,
    })),
  };
}

export function archiveFileName(exportedAt: string): string {
  return `memory-archive-${exportedAt.slice(0, 19).replace(/[:T]/g, "-")}.json`;
}

export function serializeArchive(archive: MemoryArchive): string {
  return JSON.stringify(archive, null, 2);
}
