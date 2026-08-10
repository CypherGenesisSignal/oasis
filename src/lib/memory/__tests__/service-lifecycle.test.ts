import { describe, expect, it } from "vitest";

import { MemoryTransitionError } from "../errors";
import { checkStore } from "../invariants";
import { adapterFactories, draft, makeService } from "./harness";

describe.each(adapterFactories)("lifecycle on the $name adapter", ({ create }) => {
  it("creates user memories as active and model proposals as pending", async () => {
    const service = makeService(await create());

    const mine = await service.createUserMemory(draft());
    expect(mine.status).toBe("active");
    expect(mine.revision).toBe(1);
    expect(mine.provenance.originating.origin).toEqual({ kind: "user" });

    const candidate = await service.proposeCandidate(
      draft({ title: "Prefers high contrast" }),
      { kind: "model", modelId: "local-llama", runtime: "local" },
    );
    expect(candidate.status).toBe("pending");
    expect(candidate.revision).toBeUndefined();
    expect(candidate.supersedesId).toBeUndefined();
    expect(candidate.supersededById).toBeUndefined();
  });

  it("proposing against an active record leaves that record untouched", async () => {
    const service = makeService(await create());
    const active = await service.createUserMemory(draft());
    const before = JSON.stringify(await service.get(active.id));

    const candidate = await service.proposeCandidate(
      draft({ title: "Prefers dark mode everywhere" }),
      { kind: "model", modelId: "gpt", runtime: "cloud" },
      { proposedAgainstId: active.id },
    );

    expect(candidate.proposedAgainstId).toBe(active.id);
    expect(candidate.lineageId).toBe(active.lineageId);
    expect(JSON.stringify(await service.get(active.id))).toBe(before);
  });

  it("allows several competing candidates without consuming revision numbers", async () => {
    const service = makeService(await create());
    const active = await service.createUserMemory(draft());
    const origin = { kind: "model", modelId: "m", runtime: "local" } as const;

    const a = await service.proposeCandidate(draft({ title: "A" }), origin, {
      proposedAgainstId: active.id,
    });
    const b = await service.proposeCandidate(draft({ title: "B" }), origin, {
      proposedAgainstId: active.id,
    });

    expect(a.revision).toBeUndefined();
    expect(b.revision).toBeUndefined();

    const approved = await service.approveCandidate(a.id, { mode: "supersede" });
    expect(approved.revision).toBe(2);
    const still = await service.get(b.id);
    expect(still?.status).toBe("pending");
  });

  it("update creates a new revision and supersedes the previous active record", async () => {
    const service = makeService(await create());
    const first = await service.createUserMemory(draft());
    const second = await service.updateMemory(first.id, { content: "Dark mode, always." });

    expect(second.revision).toBe(2);
    expect(second.supersedesId).toBe(first.id);
    expect(second.status).toBe("active");

    const previous = await service.get(first.id);
    expect(previous?.status).toBe("superseded");
    expect(previous?.supersededById).toBe(second.id);

    const lineage = await service.lineage(first.lineageId);
    expect(checkStore(lineage)).toEqual([]);
  });

  it("rejects illegal transitions", async () => {
    const service = makeService(await create());
    const record = await service.createUserMemory(draft());
    await service.updateMemory(record.id, { title: "Revised" });

    await expect(service.forget(record.id)).rejects.toBeInstanceOf(MemoryTransitionError);
    await expect(service.restore(record.id)).rejects.toBeInstanceOf(MemoryTransitionError);
    await expect(service.approveCandidate(record.id)).rejects.toBeInstanceOf(MemoryTransitionError);
  });

  it("rejecting a candidate keeps it out of the authoritative chain", async () => {
    const service = makeService(await create());
    const active = await service.createUserMemory(draft());
    const candidate = await service.proposeCandidate(
      draft({ title: "Maybe" }),
      { kind: "model", modelId: "m", runtime: "unknown" },
      { proposedAgainstId: active.id },
    );

    const rejected = await service.rejectCandidate(candidate.id);
    expect(rejected.status).toBe("rejected");
    expect(rejected.revision).toBeUndefined();
    expect(rejected.proposedAgainstId).toBeUndefined();
    expect((await service.get(active.id))?.status).toBe("active");
  });

  it("recall never mutates the store", async () => {
    const service = makeService(await create());
    await service.createUserMemory(draft());
    const before = await service.exportArchive();
    await service.recall({ text: "dark mode", evaluatedAt: "2026-03-01T00:00:00.000Z" });
    const after = await service.exportArchive();
    expect(after.records).toEqual(before.records);
  });
});
