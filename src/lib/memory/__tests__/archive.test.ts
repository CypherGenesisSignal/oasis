import { describe, expect, it } from "vitest";

import { ImportValidationError } from "../errors";
import { adapterFactories, draft, makeService } from "./harness";
import type { MemoryArchive } from "../types";

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

async function seeded(create: () => Promise<Awaited<ReturnType<typeof adapterFactories[0]["create"]>>>) {
  const service = makeService(await create());
  const first = await service.createUserMemory(draft());
  await service.updateMemory(first.id, { title: "Revised" });
  await service.proposeCandidate(draft({ title: "Candidate" }), {
    kind: "model",
    modelId: "m",
    runtime: "local",
  });
  return service;
}

describe.each(adapterFactories)("archive handling on the $name adapter", ({ create }) => {
  it("round-trips: export then import reproduces the same records", async () => {
    const source = await seeded(create);
    const archive = await source.exportArchive();

    const target = makeService(await create());
    const diff = await target.importArchive(clone(archive), "replace");

    expect(diff.added).toBe(archive.records.length);
    const reimported = await target.exportArchive();
    expect(reimported.records).toEqual(archive.records);
  });

  it("merge import is idempotent", async () => {
    const source = await seeded(create);
    const archive = await source.exportArchive();

    const target = makeService(await create());
    const first = await target.importArchive(clone(archive), "merge");
    const second = await target.importArchive(clone(archive), "merge");

    expect(first.added).toBe(archive.records.length);
    expect(second.added).toBe(0);
    expect(second.updated).toBe(0);
    expect(second.skipped).toBe(archive.records.length);
    expect((await target.exportArchive()).records).toEqual(archive.records);
  });

  it("reports a pre-commit diff without touching the store", async () => {
    const source = await seeded(create);
    const archive = await source.exportArchive();
    const target = makeService(await create());

    const diff = await target.inspectArchive(clone(archive), "merge");
    expect(diff.added).toBe(archive.records.length);
    expect((await target.exportArchive()).records).toHaveLength(0);
  });

  it("rejects a newer schema version", async () => {
    const service = makeService(await create());
    const archive: MemoryArchive = {
      schemaVersion: 99,
      exportedAt: new Date().toISOString(),
      records: [],
    };
    await expect(service.importArchive(archive, "replace")).rejects.toBeInstanceOf(
      ImportValidationError,
    );
  });

  it.each([
    [
      "duplicate ids",
      (archive: MemoryArchive) => {
        archive.records.push(clone(archive.records[0]!));
      },
    ],
    [
      "two active records in a lineage",
      (archive: MemoryArchive) => {
        const superseded = archive.records.find((r) => r.status === "superseded")!;
        superseded.status = "active";
      },
    ],
    [
      "dangling supersede link",
      (archive: MemoryArchive) => {
        archive.records.find((r) => r.supersedesId)!.supersedesId = "mem_missing";
      },
    ],
    [
      "pending record carrying authoritative links",
      (archive: MemoryArchive) => {
        const pending = archive.records.find((r) => r.status === "pending")!;
        pending.revision = 7;
      },
    ],
    [
      "malformed record shape",
      (archive: MemoryArchive) => {
        (archive.records[0] as unknown as { title: unknown }).title = 42;
      },
    ],
  ])("refuses an archive with %s and leaves the store unmodified", async (_name, corrupt) => {
    const source = await seeded(create);
    const archive = clone(await source.exportArchive());
    corrupt(archive);

    const target = await seeded(create);
    const before = await target.exportArchive();

    await expect(target.importArchive(archive, "replace")).rejects.toBeInstanceOf(
      ImportValidationError,
    );
    await expect(target.importArchive(archive, "merge")).rejects.toBeInstanceOf(
      ImportValidationError,
    );
    expect((await target.exportArchive()).records).toEqual(before.records);
  });

  it("refuses to rewrite originating provenance on an existing record", async () => {
    const service = await seeded(create);
    const archive = clone(await service.exportArchive());
    archive.records[0]!.provenance.originating = {
      origin: { kind: "system" },
      action: "captured",
      recordedAt: "2020-01-01T00:00:00.000Z",
    };

    const error = await service.importArchive(archive, "merge").catch((e) => e);
    expect(error).toBeInstanceOf(ImportValidationError);
    expect(error.problems.some((p: { message: string }) => p.message.includes("originating"))).toBe(
      true,
    );
  });

  it("re-importing a pool's own export changes nothing and is not mistaken for a rewrite", async () => {
    const service = await seeded(create);
    const archive = clone(await service.exportArchive());
    const diff = await service.importArchive(archive, "merge");
    expect(diff).toMatchObject({ added: 0, updated: 0, skipped: archive.records.length });
  });

  it("refuses an incoming record that rewrites a stored event without shortening the log", async () => {
    const service = await seeded(create);
    const archive = clone(await service.exportArchive());
    const target = archive.records[0]!;
    target.provenance.events[0] = { ...target.provenance.events[0]!, note: "rewritten" };
    target.provenance.events.push({ ...target.provenance.events[0]!, action: "edited" });

    const error = await service.importArchive(archive, "merge").catch((e) => e);
    expect(error).toBeInstanceOf(ImportValidationError);
    expect(error.problems.map((p: { path: string; message: string }) => `${p.path}: ${p.message}`)).toEqual([
      `records.${target.id}: incoming provenance rewrites stored events (not append-only)`,
    ]);
  });

  it("accepts an incoming record that only appends to the stored event log", async () => {
    const service = await seeded(create);
    const archive = clone(await service.exportArchive());
    const target = archive.records[0]!;
    target.provenance.events.push({ ...target.provenance.events.at(-1)!, action: "edited", note: "appended" });
    const diff = await service.importArchive(archive, "merge");
    expect(diff.updated).toBe(1);
  });

  it("refuses an incoming record whose event log lost entries", async () => {
    const service = await seeded(create);
    const record = (await service.exportArchive()).records.find(
      (r) => r.provenance.events.length > 1,
    );
    if (!record) return;

    const archive = clone(await service.exportArchive());
    const target = archive.records.find((r) => r.id === record.id)!;
    target.provenance.events = target.provenance.events.slice(0, 1);

    await expect(service.importArchive(archive, "merge")).rejects.toBeInstanceOf(
      ImportValidationError,
    );
  });
});
