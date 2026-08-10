import { describe, expect, it } from "vitest";

import { checkStore } from "../invariants";
import { adapterFactories, draft, makeService } from "./harness";

const modelOrigin = { kind: "model", modelId: "m", runtime: "local" } as const;

describe.each(adapterFactories)("lineage integrity on the $name adapter", ({ create }) => {
  it("holds after every operation in a long mixed sequence", async () => {
    const service = makeService(await create());
    const assertIntegrity = async () => {
      const all = (await service.exportArchive()).records;
      expect(checkStore(all)).toEqual([]);
      const actives = new Map<string, number>();
      for (const record of all) {
        if (record.status === "active")
          actives.set(record.lineageId, (actives.get(record.lineageId) ?? 0) + 1);
      }
      for (const count of actives.values()) expect(count).toBe(1);
    };

    const a = await service.createUserMemory(draft());
    await assertIntegrity();

    const a2 = await service.updateMemory(a.id, { content: "Revised once." });
    await assertIntegrity();

    const candidate = await service.proposeCandidate(draft({ title: "Model idea" }), modelOrigin, {
      proposedAgainstId: a2.id,
    });
    await assertIntegrity();

    const a3 = await service.approveCandidate(candidate.id, { mode: "supersede" });
    await assertIntegrity();

    const rejected = await service.proposeCandidate(draft({ title: "Bad idea" }), modelOrigin, {
      proposedAgainstId: a3.id,
    });
    await service.rejectCandidate(rejected.id);
    await assertIntegrity();

    await service.forget(a3.id);
    await assertIntegrity();

    await service.restore(a3.id);
    await assertIntegrity();

    const b = await service.createUserMemory(draft({ title: "Second lineage" }));
    await service.updateMemory(b.id, { title: "Second lineage, revised" });
    await assertIntegrity();

    await service.purgeLineage(a.lineageId);
    await assertIntegrity();

    const remaining = (await service.exportArchive()).records;
    expect(remaining.every((r) => r.lineageId === b.lineageId)).toBe(true);
  });

  it("keeps originating provenance immutable and the event log append-only", async () => {
    const service = makeService(await create());
    const first = await service.createUserMemory(draft(), {
      sourceExcerpt: "I always use dark mode.",
      sourceRef: "conversation:1#msg:4",
    });
    const originating = first.provenance.originating;

    const second = await service.updateMemory(first.id, { content: "Dark mode everywhere." });
    expect(second.provenance.originating).toEqual(originating);
    expect(second.provenance.originating.sourceExcerpt).toBe("I always use dark mode.");
    expect(second.provenance.events.map((e) => e.action)).toEqual(["edited"]);

    // the earlier revision's own log is untouched
    expect((await service.get(first.id))?.provenance.events.map((e) => e.action)).toEqual([
      "captured",
    ]);

    const forgotten = await service.forget(second.id);
    expect(forgotten.provenance.events.map((e) => e.action)).toEqual(["edited", "forgotten"]);
    const restored = await service.restore(second.id);
    expect(restored.provenance.events.map((e) => e.action)).toEqual([
      "edited",
      "forgotten",
      "restored",
    ]);
    expect(restored.provenance.originating).toEqual(originating);
  });

  it("gives a model candidate the lineage's original provenance without rewriting it", async () => {
    const service = makeService(await create());
    const active = await service.createUserMemory(draft());
    const candidate = await service.proposeCandidate(draft({ title: "Model" }), modelOrigin, {
      proposedAgainstId: active.id,
    });

    expect(candidate.provenance.originating).toEqual(active.provenance.originating);
    expect(candidate.provenance.events[0]?.origin).toEqual(modelOrigin);
  });
});
