import { describe, it, expect } from "vitest";
import { authorize, externallyReadable, assertMigrationSafe } from "../protocol";
import { makeService, draft } from "../../memory/__tests__/harness";
import { InMemoryMemoryAdapter } from "../../memory/memory-adapter-inmemory";

describe("external integration authority", () => {
  it("rejects client self-approval even if an approval grant is supplied", () => {
    expect(() => authorize({ userId: "owner", clientId: "client-a" }, "approve", ["approve"])).toThrow("reserved");
  });
  it("reserves share-history for the owner whatever the client was granted", () => {
    expect(() => authorize({ userId: "owner", clientId: "client-a" }, "share", ["read", "propose", "revise", "revoke", "approve"])).toThrow("reserved");
    expect(() => authorize({ userId: "owner" }, "share", [])).not.toThrow();
  });
  it("controls read independently from propose", () => {
    expect(() => authorize({ userId: "owner", clientId: "client-a" }, "recall", ["propose"])).toThrow("not granted");
  });
  it("controls revise independently from propose", () => {
    expect(() => authorize({ userId: "owner", clientId: "client-a" }, "revise", ["propose"])).toThrow("not granted");
  });
  it("controls revoke independently from read", () => {
    expect(() => authorize({ userId: "owner", clientId: "client-a" }, "forget", ["read"])).toThrow("not granted");
  });
  it("external proposals remain pending", async () => {
    const service = makeService(new InMemoryMemoryAdapter());
    const record = await service.proposeCandidate(draft(), { kind: "model", modelId: "oauth:client-a", runtime: "unknown" });
    expect(record.status).toBe("pending");
    expect(await service.recall()).toEqual([]);
  });
  it("approved recall excludes forgotten memory", async () => {
    const service = makeService(new InMemoryMemoryAdapter());
    const record = await service.createUserMemory(draft({ visibility: "externally-shareable" }));
    await service.forget(record.id);
    expect(await service.recall()).toEqual([]);
  });
  it("local-only active records are not external-readable", async () => {
    const service = makeService(new InMemoryMemoryAdapter());
    expect(externallyReadable(await service.createUserMemory(draft()))).toBe(false);
  });
  it("migration accepts an identical record whose keys are stored in a different order", async () => {
    const service = makeService(new InMemoryMemoryAdapter());
    const record = await service.createUserMemory(draft());
    const reorder = (value: unknown): unknown => Array.isArray(value) ? value.map(reorder)
      : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reorder(v)])) : value;
    const stored = reorder(record) as typeof record;
    expect(JSON.stringify(stored)).not.toBe(JSON.stringify(record));
    expect(() => assertMigrationSafe([record], [stored])).not.toThrow();
  });
  it("migration rejects conflicting same-ID history", async () => {
    const service = makeService(new InMemoryMemoryAdapter());
    const record = await service.createUserMemory(draft());
    const changed = structuredClone(record);
    changed.provenance.events[0] = { ...changed.provenance.originating, note: "forged" };
    expect(() => assertMigrationSafe([changed], [record])).toThrow("cannot overwrite");
  });
});