import { describe, expect, it } from "vitest";

import { MemoryNotFoundError } from "../errors";
import { checkStore } from "../invariants";
import { adapterFactories, draft, makeService } from "./harness";

const { sourceConfidence: _confidence, ...unrated } = draft();

describe.each(adapterFactories)("sharing and defaults on the $name adapter", ({ create }) => {
  it("gives a model proposal that states no confidence the conservative default of 0.5", async () => {
    const service = makeService(await create());
    const candidate = await service.proposeCandidate(unrated, { kind: "model", modelId: "m", runtime: "local" });
    expect(candidate.sourceConfidence).toBe(0.5);
  });

  it("keeps a confidence the model states, and keeps 0.9 as the default for the user's own memories", async () => {
    const service = makeService(await create());
    const stated = await service.proposeCandidate({ ...unrated, sourceConfidence: 0.8 }, { kind: "model", modelId: "m", runtime: "local" });
    expect(stated.sourceConfidence).toBe(0.8);
    expect((await service.createUserMemory(unrated)).sourceConfidence).toBe(0.9);
  });

  it("share-history marks every version shareable and records it, without touching content, status or links", async () => {
    const service = makeService(await create());
    const first = await service.createUserMemory(draft({ title: "v1" }));
    const second = await service.updateMemory(first.id, { title: "v2", visibility: "externally-shareable" });
    const candidate = await service.proposeCandidate(draft({ title: "idea" }), { kind: "model", modelId: "m", runtime: "local" }, { proposedAgainstId: second.id });
    const before = await service.lineage(first.lineageId);

    const after = await service.shareLineage(first.lineageId);

    expect(after).toHaveLength(3);
    expect(after.every((r) => r.visibility === "externally-shareable")).toBe(true);
    for (const record of after) {
      const was = before.find((r) => r.id === record.id)!;
      expect({ ...record, visibility: was.visibility, updatedAt: was.updatedAt, provenance: was.provenance }).toEqual(was);
      expect(record.provenance.originating).toEqual(was.provenance.originating);
      expect(record.provenance.events.slice(0, was.provenance.events.length)).toEqual(was.provenance.events);
    }
    // Only records that were private gain an event; the already-shareable one is untouched.
    expect(after.find((r) => r.id === first.id)?.provenance.events.at(-1)).toMatchObject({ action: "edited", origin: { kind: "user" } });
    expect(after.find((r) => r.id === candidate.id)?.provenance.events).toHaveLength(2);
    expect(after.find((r) => r.id === second.id)).toEqual(before.find((r) => r.id === second.id));
    expect(checkStore((await service.exportArchive()).records)).toEqual([]);
  });

  it("share-history leaves other histories alone and rejects an unknown one", async () => {
    const service = makeService(await create());
    const mine = await service.createUserMemory(draft({ title: "share me" }));
    const other = await service.createUserMemory(draft({ title: "stay private" }));
    await service.shareLineage(mine.lineageId);
    expect((await service.require(other.id)).visibility).toBe("local-only");
    await expect(service.shareLineage("lin_missing")).rejects.toBeInstanceOf(MemoryNotFoundError);
  });
});
