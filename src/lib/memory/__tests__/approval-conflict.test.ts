import { describe, expect, it } from "vitest";

import { MemoryConflictError } from "../errors";
import { checkStore } from "../invariants";
import { adapterFactories, draft, makeService } from "./harness";

const modelOrigin = { kind: "model", modelId: "local-llama", runtime: "local" } as const;

describe.each(adapterFactories)("approval conflicts on the $name adapter", ({ create }) => {
  it("strict mode refuses when the lineage already has an active record", async () => {
    const service = makeService(await create());
    const active = await service.createUserMemory(draft());
    const candidate = await service.proposeCandidate(draft({ title: "New" }), modelOrigin, {
      proposedAgainstId: active.id,
    });

    const error = await service.approveCandidate(candidate.id).catch((e) => e);
    expect(error).toBeInstanceOf(MemoryConflictError);
    expect(error.code).toBe("LINEAGE_ALREADY_ACTIVE");
    expect(error.activeId).toBe(active.id);

    expect((await service.get(active.id))?.status).toBe("active");
    expect((await service.get(candidate.id))?.status).toBe("pending");
  });

  it("supersede mode replaces the active record atomically", async () => {
    const service = makeService(await create());
    const active = await service.createUserMemory(draft());
    const candidate = await service.proposeCandidate(draft({ title: "New" }), modelOrigin, {
      proposedAgainstId: active.id,
    });

    const promoted = await service.approveCandidate(candidate.id, { mode: "supersede" });
    expect(promoted.status).toBe("active");
    expect(promoted.revision).toBe(2);
    expect(promoted.supersedesId).toBe(active.id);
    expect(promoted.proposedAgainstId).toBeUndefined();
    expect(promoted.provenance.events.map((e) => e.action)).toEqual(["captured", "approved"]);

    const previous = await service.get(active.id);
    expect(previous?.status).toBe("superseded");
    expect(previous?.supersededById).toBe(candidate.id);
    expect(checkStore(await service.lineage(active.lineageId))).toEqual([]);
  });

  it("raises CANDIDATE_BASE_STALE when the base moved on, and mutates nothing", async () => {
    const service = makeService(await create());
    const first = await service.createUserMemory(draft());
    const candidate = await service.proposeCandidate(draft({ title: "New" }), modelOrigin, {
      proposedAgainstId: first.id,
    });
    const second = await service.updateMemory(first.id, { content: "Changed by the user." });

    const before = await service.exportArchive();
    const error = await service
      .approveCandidate(candidate.id, { mode: "supersede" })
      .catch((e) => e);

    expect(error).toBeInstanceOf(MemoryConflictError);
    expect(error.code).toBe("CANDIDATE_BASE_STALE");
    expect(error.expectedBaseId).toBe(first.id);
    expect(error.activeId).toBe(second.id);
    expect((await service.exportArchive()).records).toEqual(before.records);
  });

  it("approves a fresh candidate into an empty lineage", async () => {
    const service = makeService(await create());
    const candidate = await service.proposeCandidate(draft(), modelOrigin);
    const approved = await service.approveCandidate(candidate.id);
    expect(approved.status).toBe("active");
    expect(approved.revision).toBe(1);
    expect(checkStore(await service.lineage(approved.lineageId))).toEqual([]);
  });

  it("refuses to propose against a record that is no longer active", async () => {
    const service = makeService(await create());
    const first = await service.createUserMemory(draft());
    await service.updateMemory(first.id, { title: "Revised" });

    const error = await service
      .proposeCandidate(draft(), modelOrigin, { proposedAgainstId: first.id })
      .catch((e) => e);
    expect(error).toBeInstanceOf(MemoryConflictError);
    expect(error.code).toBe("CANDIDATE_BASE_STALE");
  });
});
