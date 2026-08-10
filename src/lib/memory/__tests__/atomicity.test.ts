import { describe, expect, it } from "vitest";

import { revisionTx, statusTx } from "../transactions";
import { adapterFactories, draft, makeService } from "./harness";
import type { MemoryRecord } from "../types";

/**
 * Multi-record lineage writes are all-or-nothing. These drive the adapter
 * contract directly with a transaction that violates an invariant and assert
 * that NOTHING was written — not the valid half of the transaction either.
 */
describe.each(adapterFactories)("transaction atomicity on the $name adapter", ({ create }) => {
  it("rolls back a revision transaction that would leave two active records", async () => {
    const adapter = await create();
    const service = makeService(adapter);
    const active = await service.createUserMemory(draft());
    const before = await adapter.exportAll();

    // "previous" is NOT flipped to superseded -> two active records in one lineage.
    const next: MemoryRecord = {
      ...active,
      id: "mem_bad0001",
      revision: 2,
      supersedesId: active.id,
      title: "Illegal second active",
    };

    await expect(
      adapter.commitRevision(revisionTx({ lineageId: active.lineageId, next })),
    ).rejects.toBeTruthy();

    expect((await adapter.exportAll()).records).toEqual(before.records);
    expect(await adapter.get("mem_bad0001")).toBeNull();
  });

  it("rolls back the whole transaction when one of several alsoWrite records is invalid", async () => {
    const adapter = await create();
    const service = makeService(adapter);
    const active = await service.createUserMemory(draft());
    const candidate = await service.proposeCandidate(
      draft({ title: "Candidate" }),
      { kind: "model", modelId: "m", runtime: "local" },
      { proposedAgainstId: active.id },
    );
    const before = await adapter.exportAll();

    const previous: MemoryRecord = { ...active, status: "superseded", supersededById: "mem_new0001" };
    const next: MemoryRecord = {
      ...candidate,
      id: "mem_new0001",
      status: "active",
      revision: 2,
      supersedesId: active.id,
    };
    // A malformed sibling in the same unit of work must abort everything.
    const broken = { ...candidate, revision: 9 } as MemoryRecord; // pending + revision = illegal

    await expect(
      adapter.commitRevision(
        revisionTx({ lineageId: active.lineageId, next, previous, alsoWrite: [broken] }),
      ),
    ).rejects.toBeTruthy();

    const after = await adapter.exportAll();
    expect(after.records).toEqual(before.records);
    expect(await adapter.get("mem_new0001")).toBeNull();
    expect((await adapter.get(active.id))!.status).toBe("active");
  });

  it("rolls back an illegal status transaction", async () => {
    const adapter = await create();
    const service = makeService(adapter);
    const active = await service.createUserMemory(draft());
    const before = await adapter.exportAll();

    const record: MemoryRecord = { ...active, status: "pending", revision: 4 };
    await expect(
      adapter.setStatus(statusTx({ id: active.id, from: "active", to: "pending", record })),
    ).rejects.toBeTruthy();

    expect((await adapter.exportAll()).records).toEqual(before.records);
  });

  it("service-level approval failures leave both the candidate and the base untouched", async () => {
    const adapter = await create();
    const service = makeService(adapter);
    const active = await service.createUserMemory(draft());
    const candidate = await service.proposeCandidate(
      draft({ title: "Competing" }),
      { kind: "model", modelId: "m", runtime: "local" },
      { proposedAgainstId: active.id },
    );
    const before = await adapter.exportAll();

    await expect(service.approveCandidate(candidate.id, { mode: "strict" })).rejects.toBeTruthy();

    expect((await adapter.exportAll()).records).toEqual(before.records);
    expect((await service.require(candidate.id)).status).toBe("pending");
    expect((await service.require(active.id)).status).toBe("active");
  });
});
