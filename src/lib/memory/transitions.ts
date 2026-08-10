import { MemoryTransitionError } from "./errors";
import type { MemoryId, MemoryStatus } from "./types";

/**
 * The only permitted status edges. Everything else — including self-transitions
 * and anything out of "superseded" / "rejected" — is illegal.
 */
export const PERMITTED_TRANSITIONS: ReadonlyArray<readonly [MemoryStatus, MemoryStatus]> = [
  ["pending", "active"], // approval
  ["pending", "rejected"], // rejection
  ["active", "superseded"], // revision / supersede
  ["active", "forgotten"], // forget
  ["forgotten", "active"], // restore (only when the lineage has no active record)
] as const;

export function isPermittedTransition(from: MemoryStatus, to: MemoryStatus): boolean {
  return PERMITTED_TRANSITIONS.some(([f, t]) => f === from && t === to);
}

export function assertTransition(id: MemoryId, from: MemoryStatus, to: MemoryStatus): void {
  if (!isPermittedTransition(from, to)) {
    throw new MemoryTransitionError(id, from, to);
  }
}

/** Statuses that may never appear in recall results. */
export const NON_RECALLABLE_STATUSES: readonly MemoryStatus[] = [
  "pending",
  "superseded",
  "rejected",
  "forgotten",
];

export function isRecallable(status: MemoryStatus): boolean {
  return status === "active";
}
