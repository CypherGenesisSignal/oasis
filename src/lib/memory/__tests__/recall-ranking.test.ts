import { describe, expect, it } from "vitest";

import { adapterFactories, draft, makeService } from "./harness";

const EVAL = "2026-06-01T00:00:00.000Z";

describe.each(adapterFactories)("natural recall ranking on the $name adapter", ({ create }) => {
  it("ranks an exact title above repeated words and every other matching field", async () => {
    const service = makeService(await create());
    const exact = await service.createUserMemory(draft({ title: "The Thrill", content: "A named project.", sourceConfidence: 0 }));
    await service.createUserMemory(draft({ title: "Thrill overview", content: "the thrill ".repeat(200), tags: ["thrill"], scope: { kind: "project", projectId: "thrill" }, sourceConfidence: 1 }));
    const results = await service.recall({ text: " THE   THRILL! ", evaluatedAt: EVAL });
    expect(results[0]!.record.id).toBe(exact.id);
    expect(results[0]!.retrievalScore).toBeGreaterThan(results[1]!.retrievalScore);
    expect(results[0]!.explanation.reason).toContain("Exact title match");
  });

  it("keeps articles significant for full-title priority", async () => {
    const service = makeService(await create());
    await service.createUserMemory(draft({ title: "Thrill", content: "A different name." }));
    const exact = await service.createUserMemory(draft({ title: "The Thrill", content: "A named project." }));
    expect((await service.recall({ text: "the thrill", evaluatedAt: EVAL }))[0]!.record.id).toBe(exact.id);
  });

  it("ignores filler-only content but still supports exact filler-only titles", async () => {
    const service = makeService(await create());
    await service.createUserMemory(draft({ title: "Unrelated", content: "the and a of to ".repeat(100) }));
    const exact = await service.createUserMemory(draft({ title: "The", content: "A named work." }));
    expect((await service.recall({ text: "the", evaluatedAt: EVAL })).map((hit) => hit.record.id)).toEqual([exact.id]);
    expect(await service.recall({ text: "and of", evaluatedAt: EVAL })).toEqual([]);
    expect(await service.recall({ evaluatedAt: EVAL })).toHaveLength(2);
  });

  it("does not reward repeated document terms or repeated query terms", async () => {
    const service = makeService(await create(), () => "2026-01-01T00:00:00.000Z");
    await service.createUserMemory(draft({ title: "Brief", content: "thrill", tags: ["thrill"] }));
    await service.createUserMemory(draft({ title: "Long", content: "thrill ".repeat(100), tags: ["thrill", "thrill notes"] }));
    const once = await service.recall({ text: "thrill", evaluatedAt: EVAL });
    const repeated = await service.recall({ text: "the thrill thrill and thrill", evaluatedAt: EVAL });
    expect(once[0]!.retrievalScore).toBe(once[1]!.retrievalScore);
    expect(repeated).toEqual(once);
    expect(once[0]!.explanation.reason).toContain("1 search term matched in content");
  });

  it("explains distinct terms per field and identifies secondary factors without mutating records", async () => {
    const service = makeService(await create());
    await service.createUserMemory(draft({ title: "Notes", content: "repair tools repair tools" }));
    const before = await service.exportArchive();
    const results = await service.recall({ text: "the repair and tools", evaluatedAt: EVAL });
    expect(results[0]!.explanation.matchedTerms).toEqual(["repair", "tools"]);
    expect(results[0]!.explanation.reason).toContain("2 search terms matched in content");
    expect(results[0]!.explanation.reason).toContain("Secondary factors");
    expect((await service.exportArchive()).records).toEqual(before.records);
    expect(await service.recall({ text: "the repair and tools", evaluatedAt: EVAL })).toEqual(results);
  });

  it("applies the same text matching in browse and recall while retaining filters", async () => {
    const service = makeService(await create());
    const exact = await service.createUserMemory(draft({ title: "A", content: "Named item.", scope: { kind: "project", projectId: "p1" } }));
    await service.createUserMemory(draft({ title: "Other", content: "the a and", scope: { kind: "project", projectId: "p2" } }));
    expect((await service.search({ text: "a" })).map((r) => r.id)).toEqual([exact.id]);
    expect(await service.recall({ text: "a", projectId: "p2", evaluatedAt: EVAL })).toEqual([]);
  });
});
