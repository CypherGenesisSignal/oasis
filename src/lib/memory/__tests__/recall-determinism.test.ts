import { describe, expect, it } from "vitest";

import { adapterFactories, draft, makeService } from "./harness";

const EVAL = "2026-06-01T00:00:00.000Z";

describe.each(adapterFactories)("recall determinism on the $name adapter", ({ create }) => {
  it("produces identical ordering, scores and explanations across runs", async () => {
    const service = makeService(await create());
    await service.createUserMemory(draft({ title: "Dark mode", tags: ["ui"] }));
    await service.createUserMemory(
      draft({ title: "Deploy target", content: "Deploys go to the edge runtime.", tags: ["ops"] }),
    );
    await service.createUserMemory(
      draft({ title: "Dark palette", content: "Dark greys, never pure black.", tags: ["ui"] }),
    );

    const first = await service.recall({ text: "dark", evaluatedAt: EVAL });
    const second = await service.recall({ text: "dark", evaluatedAt: EVAL });

    expect(second).toEqual(first);
    // "Dark palette" matches "dark" in both title and content, so it outranks
    expect(first.map((r) => r.record.title)).toEqual(["Dark palette", "Dark mode"]);
    expect(first[0]!.explanation.matchedOn).toContain("title");
    expect(first[0]!.explanation.matchedTerms).toEqual(["dark"]);
    expect(first[0]!.explanation.reason).toContain("1 search term matched in title");
  });

  it("breaks ties by a total, stable cascade", async () => {
    const service = makeService(await create(), () => "2026-01-01T00:00:00.000Z");
    for (let i = 0; i < 5; i += 1) {
      await service.createUserMemory(draft({ title: "Same title", content: "Same content." }));
    }

    const runs = await Promise.all([
      service.recall({ text: "same", evaluatedAt: EVAL }),
      service.recall({ text: "same", evaluatedAt: EVAL }),
      service.recall({ text: "same", evaluatedAt: EVAL }),
    ]);

    const ids = runs.map((run) => run.map((r) => r.record.id));
    expect(ids[1]).toEqual(ids[0]);
    expect(ids[2]).toEqual(ids[0]);
    expect(ids[0]).toHaveLength(5);
    expect(new Set(runs[0]!.map((r) => r.retrievalScore)).size).toBe(1);
    // fully tied records still come back in one fixed order
    const lineages = runs[0]!.map((r) => r.record.lineageId);
    expect(lineages).toEqual([...lineages].sort());
  });

  it("never returns pending, superseded, rejected or forgotten records", async () => {
    const service = makeService(await create());
    const active = await service.createUserMemory(draft({ title: "Recall me" }));
    await service.updateMemory(active.id, { title: "Recall me still" });

    const pending = await service.proposeCandidate(draft({ title: "Recall me too" }), {
      kind: "model",
      modelId: "m",
      runtime: "cloud",
    });
    const rejected = await service.proposeCandidate(draft({ title: "Recall me maybe" }), {
      kind: "model",
      modelId: "m",
      runtime: "cloud",
    });
    await service.rejectCandidate(rejected.id);

    const forgotten = await service.createUserMemory(draft({ title: "Recall me never" }));
    await service.forget(forgotten.id);

    const results = await service.recall({ text: "recall", evaluatedAt: EVAL });
    expect(results.map((r) => r.record.title)).toEqual(["Recall me still"]);
    expect(results.every((r) => r.record.status === "active")).toBe(true);
    expect(results.some((r) => r.record.id === pending.id)).toBe(false);
  });

  it("honours filters and the limit without changing the ordering rule", async () => {
    const service = makeService(await create());
    await service.createUserMemory(
      draft({ title: "Project rule", scope: { kind: "project", projectId: "p1" } }),
    );
    await service.createUserMemory(
      draft({ title: "Other project rule", scope: { kind: "project", projectId: "p2" } }),
    );

    const scoped = await service.recall({ projectId: "p1", evaluatedAt: EVAL });
    expect(scoped).toHaveLength(1);
    expect(scoped[0]!.record.title).toBe("Project rule");

    const limited = await service.recall({ limit: 1, evaluatedAt: EVAL });
    expect(limited).toHaveLength(1);
  });

  it("does not consult the wall clock", async () => {
    const service = makeService(await create());
    await service.createUserMemory(draft());
    const a = await service.recall({ text: "dark", evaluatedAt: EVAL });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const b = await service.recall({ text: "dark", evaluatedAt: EVAL });
    expect(b).toEqual(a);
  });
});
