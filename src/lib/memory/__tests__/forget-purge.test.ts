import { describe, expect, it } from "vitest";

import { MemoryConflictError, MemoryTransitionError } from "../errors";
import { adapterFactories, draft, makeService } from "./harness";

describe.each(adapterFactories)("forget vs purge on the $name adapter", ({ create }) => {
  it("forget removes the record from recall immediately but keeps it stored", async () => {
    const service = makeService(await create());
    const record = await service.createUserMemory(draft());

    expect(await service.recall({ text: "dark" })).toHaveLength(1);

    const forgotten = await service.forget(record.id);
    expect(forgotten.status).toBe("forgotten");
    expect(forgotten.forgottenAt).toBeTruthy();
    expect(forgotten.provenance.events.map((e) => e.action)).toEqual(["captured", "forgotten"]);

    expect(await service.recall({ text: "dark" })).toHaveLength(0);
    expect(await service.recall({})).toHaveLength(0);
    expect(await service.get(record.id)).not.toBeNull();
    expect(await service.search({ statuses: ["forgotten"] })).toHaveLength(1);
  });

  it("restore returns a forgotten record to active", async () => {
    const service = makeService(await create());
    const record = await service.createUserMemory(draft());
    await service.forget(record.id);

    const restored = await service.restore(record.id);
    expect(restored.status).toBe("active");
    expect(restored.forgottenAt).toBeUndefined();
    expect(restored.provenance.events.map((e) => e.action)).toEqual([
      "captured",
      "forgotten",
      "restored",
    ]);
    expect(await service.recall({ text: "dark" })).toHaveLength(1);
  });

  it("restore is refused while the lineage already has an active record", async () => {
    const service = makeService(await create());
    const first = await service.createUserMemory(draft());
    const second = await service.updateMemory(first.id, { title: "Revised" });

    // second is active; forgetting and restoring it is fine, restoring twice is not
    await service.forget(second.id);
    await service.restore(second.id);

    const error = await service.restore(second.id).catch((e) => e);
    expect(error).toBeInstanceOf(MemoryTransitionError);
    expect((await service.get(second.id))?.status).toBe("active");
  });

  it("a forgotten record cannot be restored under a live sibling", async () => {
    const adapter = await create();
    const service = makeService(adapter);
    const first = await service.createUserMemory(draft());
    const forgotten = await service.forget(first.id);

    // reconstruct a lineage that already has an active record alongside the forgotten one
    const revived = { ...forgotten, id: "mem_live0001", revision: 2, status: "active" as const };
    delete (revived as { forgottenAt?: string }).forgottenAt;
    await adapter.putNewLineage(revived);

    const error = await service.restore(first.id).catch((e) => e);
    expect(error).toBeInstanceOf(MemoryConflictError);
    expect(error.code).toBe("LINEAGE_HAS_ACTIVE_RECORD");
    expect((await service.get(first.id))?.status).toBe("forgotten");
  });


  it("purge permanently removes an entire lineage and nothing else", async () => {
    const service = makeService(await create());
    const doomed = await service.createUserMemory(draft());
    await service.updateMemory(doomed.id, { title: "Revised" });
    const keeper = await service.createUserMemory(draft({ title: "Keep me" }));

    await service.purgeLineage(doomed.lineageId);

    expect(await service.lineage(doomed.lineageId)).toHaveLength(0);
    expect(await service.get(doomed.id)).toBeNull();
    expect(await service.get(keeper.id)).not.toBeNull();
  });

  it("exposes no API path that physically deletes a single revision", async () => {
    const service = makeService(await create());
    const record = await service.createUserMemory(draft());
    const second = await service.updateMemory(record.id, { title: "Revised" });
    await service.forget(second.id);

    const lineage = await service.lineage(record.lineageId);
    expect(lineage.map((r) => r.revision)).toEqual([1, 2]);
  });

  it("forgetting the active record leaves the lineage with no active record", async () => {
    const service = makeService(await create());
    const first = await service.createUserMemory(draft());
    const second = await service.updateMemory(first.id, { title: "Revised" });
    await service.forget(second.id);

    const lineage = await service.lineage(first.lineageId);
    expect(lineage.filter((r) => r.status === "active")).toHaveLength(0);
    expect(await service.recall({})).toHaveLength(0);
  });

});
