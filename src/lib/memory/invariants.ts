import type { LineageId, MemoryRecord } from "./types";

/** Pure predicates over records and lineages. No IO, no throwing. */

export function groupByLineage(records: MemoryRecord[]): Map<LineageId, MemoryRecord[]> {
  const map = new Map<LineageId, MemoryRecord[]>();
  for (const record of records) {
    const bucket = map.get(record.lineageId);
    if (bucket) bucket.push(record);
    else map.set(record.lineageId, [record]);
  }
  return map;
}

export function activeRecordOf(records: MemoryRecord[]): MemoryRecord | undefined {
  return records.find((r) => r.status === "active");
}

export function authoritativeRecords(records: MemoryRecord[]): MemoryRecord[] {
  return records.filter((r) => r.status !== "pending" && r.status !== "rejected");
}

export function nextRevisionNumber(records: MemoryRecord[]): number {
  const revisions = records
    .map((r) => r.revision)
    .filter((n): n is number => typeof n === "number");
  return revisions.length === 0 ? 1 : Math.max(...revisions) + 1;
}

function isIsoDate(value: string): boolean {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

/** Checks one record in isolation. Returns a list of human-readable violations. */
export function checkRecord(record: MemoryRecord): string[] {
  const problems: string[] = [];
  const at = `record ${record.id}`;

  // pending candidates and rejected candidates never join the authoritative chain
  const isCandidate = record.status === "pending" || record.status === "rejected";

  if (isCandidate) {
    if (record.revision !== undefined)
      problems.push(`${at}: ${record.status} records must not carry a revision number`);
    if (record.supersedesId !== undefined)
      problems.push(`${at}: ${record.status} records must not set supersedesId`);
    if (record.supersededById !== undefined)
      problems.push(`${at}: ${record.status} records must not set supersededById`);
  } else {
    if (typeof record.revision !== "number" || record.revision < 1)
      problems.push(`${at}: non-candidate records need a revision number >= 1`);
  }

  if (record.status !== "pending" && record.proposedAgainstId !== undefined)
    problems.push(`${at}: proposedAgainstId is only valid on pending records`);

  if (record.status === "forgotten" && !record.forgottenAt)
    problems.push(`${at}: forgotten records must carry forgottenAt`);
  if (record.status !== "forgotten" && record.forgottenAt)
    problems.push(`${at}: forgottenAt is only valid on forgotten records`);

  if (record.sourceConfidence < 0 || record.sourceConfidence > 1)
    problems.push(`${at}: sourceConfidence must be within 0..1`);

  if (!record.provenance?.originating)
    problems.push(`${at}: provenance.originating is required`);
  if (!record.provenance?.events?.length)
    problems.push(`${at}: provenance.events must contain at least one entry`);
  else {
    const events = record.provenance.events;
    for (const event of events) {
      if (!isIsoDate(event.recordedAt))
        problems.push(`${at}: provenance event has an invalid recordedAt`);
    }
    for (let i = 1; i < events.length; i += 1) {
      const prev = events[i - 1]!;
      const current = events[i]!;
      if (Date.parse(current.recordedAt) < Date.parse(prev.recordedAt))
        problems.push(`${at}: provenance events are not chronologically ordered`);
    }
  }

  return problems;
}

/** Checks the structural integrity of a single lineage. */
export function checkLineage(lineageId: LineageId, records: MemoryRecord[]): string[] {
  const problems: string[] = [];
  const at = `lineage ${lineageId}`;
  const byId = new Map(records.map((r) => [r.id, r]));

  for (const record of records) {
    if (record.lineageId !== lineageId)
      problems.push(`${at}: record ${record.id} belongs to a different lineage`);
    problems.push(...checkRecord(record));
  }

  const actives = records.filter((r) => r.status === "active");
  if (actives.length > 1)
    problems.push(
      `${at}: ${actives.length} active records (${actives.map((r) => r.id).join(", ")})`,
    );

  const revisions = authoritativeRecords(records)
    .map((r) => r.revision)
    .filter((n): n is number => typeof n === "number")
    .sort((a, b) => a - b);
  const unique = new Set(revisions);
  if (unique.size !== revisions.length) problems.push(`${at}: duplicate revision numbers`);
  revisions.forEach((revision, index) => {
    if (revision !== index + 1)
      problems.push(`${at}: revision numbers are not contiguous from 1`);
  });

  for (const record of records) {
    if (record.supersedesId) {
      const prev = byId.get(record.supersedesId);
      if (!prev) problems.push(`${at}: ${record.id} supersedes a missing record`);
      else if (prev.supersededById !== record.id)
        problems.push(`${at}: supersede link between ${prev.id} and ${record.id} is not symmetric`);
    }
    if (record.supersededById) {
      const next = byId.get(record.supersededById);
      if (!next) problems.push(`${at}: ${record.id} is superseded by a missing record`);
      else if (next.supersedesId !== record.id)
        problems.push(`${at}: supersede link between ${record.id} and ${next.id} is not symmetric`);
      if (record.status === "active")
        problems.push(`${at}: ${record.id} is active but marked as superseded by another record`);
    }
    if (record.proposedAgainstId) {
      if (!byId.has(record.proposedAgainstId))
        problems.push(`${at}: candidate ${record.id} proposes against a missing record`);
    }
  }

  problems.push(...detectCycles(lineageId, records));

  return problems;
}

function detectCycles(lineageId: LineageId, records: MemoryRecord[]): string[] {
  const byId = new Map(records.map((r) => [r.id, r]));
  for (const start of records) {
    const seen = new Set<string>([start.id]);
    let cursor = start.supersededById ? byId.get(start.supersededById) : undefined;
    while (cursor) {
      if (seen.has(cursor.id)) return [`lineage ${lineageId}: supersede chain contains a cycle`];
      seen.add(cursor.id);
      cursor = cursor.supersededById ? byId.get(cursor.supersededById) : undefined;
    }
  }
  return [];
}

/** Checks an entire store snapshot. */
export function checkStore(records: MemoryRecord[]): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const record of records) {
    if (ids.has(record.id)) problems.push(`duplicate record id ${record.id}`);
    ids.add(record.id);
  }
  for (const [lineageId, group] of groupByLineage(records)) {
    problems.push(...checkLineage(lineageId, group));
  }
  return problems;
}
