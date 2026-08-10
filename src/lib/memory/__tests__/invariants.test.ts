import { describe, expect, it } from "vitest";

import { checkLineage, checkRecord, checkStore, nextRevisionNumber } from "../invariants";
import { isPermittedTransition, PERMITTED_TRANSITIONS } from "../transitions";
import { MEMORY_STATUSES, type MemoryRecord } from "../types";

const base: MemoryRecord = {
  id: "mem_a",
  lineageId: "lin_1",
  revision: 1,
  title: "t",
  content: "c",
  type: "fact",
  scope: { kind: "personal" },
  tags: [],
  status: "active",
  sourceConfidence: 0.9,
  visibility: "local-only",
  provenance: {
    originating: { origin: { kind: "user" }, action: "captured", recordedAt: "2026-01-01T00:00:00.000Z" },
    events: [{ origin: { kind: "user" }, action: "captured", recordedAt: "2026-01-01T00:00:00.000Z" }],
  },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  schemaVersion: 1,
};

describe("record invariants", () => {
  it("accepts a well-formed active record", () => {
    expect(checkRecord(base)).toEqual([]);
  });

  it("rejects a pending record that carries authoritative lineage links", () => {
    const problems = checkRecord({
      ...base,
      status: "pending",
      revision: 2,
      supersedesId: "mem_b",
      supersededById: "mem_c",
    });
    expect(problems.join(" ")).toContain("must not carry a revision number");
    expect(problems.join(" ")).toContain("must not set supersedesId");
    expect(problems.join(" ")).toContain("must not set supersededById");
  });

  it("rejects proposedAgainstId on non-pending records", () => {
    expect(checkRecord({ ...base, proposedAgainstId: "mem_x" }).join(" ")).toContain(
      "only valid on pending records",
    );
  });

  it("requires forgottenAt exactly on forgotten records", () => {
    expect(checkRecord({ ...base, status: "forgotten" }).join(" ")).toContain("forgottenAt");
    expect(checkRecord({ ...base, forgottenAt: base.createdAt }).join(" ")).toContain("forgottenAt");
  });

  it("requires an append-only, ordered provenance log", () => {
    const out = checkRecord({
      ...base,
      provenance: {
        originating: base.provenance.originating,
        events: [
          { origin: { kind: "user" }, action: "edited", recordedAt: "2026-02-01T00:00:00.000Z" },
          { origin: { kind: "user" }, action: "captured", recordedAt: "2026-01-01T00:00:00.000Z" },
        ],
      },
    });
    expect(out.join(" ")).toContain("not chronologically ordered");
  });
});

describe("lineage invariants", () => {
  const second: MemoryRecord = { ...base, id: "mem_b", revision: 2, supersedesId: "mem_a" };

  it("accepts a valid two-revision lineage", () => {
    const first: MemoryRecord = { ...base, status: "superseded", supersededById: "mem_b" };
    expect(checkLineage("lin_1", [first, second])).toEqual([]);
  });

  it("detects two active records", () => {
    expect(checkLineage("lin_1", [base, { ...base, id: "mem_b", revision: 2 }]).join(" ")).toContain(
      "2 active records",
    );
  });

  it("detects non-contiguous revisions", () => {
    const gap: MemoryRecord = { ...base, id: "mem_b", revision: 5, status: "superseded" };
    expect(checkLineage("lin_1", [base, gap]).join(" ")).toContain("not contiguous");
  });

  it("detects asymmetric supersede links", () => {
    const first: MemoryRecord = { ...base, status: "superseded" };
    expect(checkLineage("lin_1", [first, second]).join(" ")).toContain("not symmetric");
  });

  it("detects dangling supersede references", () => {
    expect(checkLineage("lin_1", [{ ...base, supersedesId: "mem_missing" }]).join(" ")).toContain(
      "supersedes a missing record",
    );
  });

  it("detects duplicate ids across the store", () => {
    expect(checkStore([base, base]).join(" ")).toContain("duplicate record id");
  });

  it("ignores candidates when computing the next revision", () => {
    const candidate: MemoryRecord = { ...base, id: "mem_c", status: "pending" };
    delete candidate.revision;
    expect(nextRevisionNumber([base, candidate])).toBe(2);
  });
});

describe("status state machine", () => {
  it("permits exactly the documented edges", () => {
    const permitted = new Set(PERMITTED_TRANSITIONS.map(([f, t]) => `${f}->${t}`));
    for (const from of MEMORY_STATUSES) {
      for (const to of MEMORY_STATUSES) {
        expect(isPermittedTransition(from, to)).toBe(permitted.has(`${from}->${to}`));
      }
    }
  });

  it("forbids self-transitions and anything out of terminal states", () => {
    for (const status of MEMORY_STATUSES) expect(isPermittedTransition(status, status)).toBe(false);
    for (const to of MEMORY_STATUSES) {
      expect(isPermittedTransition("superseded", to)).toBe(false);
      expect(isPermittedTransition("rejected", to)).toBe(false);
    }
  });
});
