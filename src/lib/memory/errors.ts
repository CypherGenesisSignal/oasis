import type { LineageId, MemoryId, MemoryStatus } from "./types";

export class MemoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export type MemoryConflictCode =
  | "LINEAGE_ALREADY_ACTIVE"
  | "CANDIDATE_BASE_STALE"
  | "LINEAGE_HAS_ACTIVE_RECORD";

export class MemoryConflictError extends MemoryError {
  code: MemoryConflictCode;
  lineageId: LineageId;
  activeId: MemoryId | undefined;
  expectedBaseId: MemoryId | undefined;
  candidateId: MemoryId | undefined;

  constructor(init: {
    code: MemoryConflictCode;
    lineageId: LineageId;
    activeId?: MemoryId;
    expectedBaseId?: MemoryId;
    candidateId?: MemoryId;
    message?: string;
  }) {
    super(init.message ?? `${init.code} on lineage ${init.lineageId}`);
    this.code = init.code;
    this.lineageId = init.lineageId;
    this.activeId = init.activeId;
    this.expectedBaseId = init.expectedBaseId;
    this.candidateId = init.candidateId;
  }
}

export class MemoryTransitionError extends MemoryError {
  from: MemoryStatus;
  to: MemoryStatus;
  id: MemoryId;

  constructor(id: MemoryId, from: MemoryStatus, to: MemoryStatus) {
    super(`Illegal memory status transition "${from}" -> "${to}" on ${id}`);
    this.id = id;
    this.from = from;
    this.to = to;
  }
}

export class MemoryNotFoundError extends MemoryError {
  id: MemoryId;
  constructor(id: MemoryId) {
    super(`Memory ${id} not found`);
    this.id = id;
  }
}

export class MemoryInvariantError extends MemoryError {
  violations: string[];
  constructor(violations: string[]) {
    super(`Memory invariant violated: ${violations.join("; ")}`);
    this.violations = violations;
  }
}

export interface ImportProblem {
  path: string;
  message: string;
}

export class ImportValidationError extends MemoryError {
  problems: ImportProblem[];
  constructor(problems: ImportProblem[]) {
    super(
      `Archive rejected (${problems.length} problem${problems.length === 1 ? "" : "s"}): ` +
        problems.map((p) => `${p.path}: ${p.message}`).join("; "),
    );
    this.problems = problems;
  }
}
