import { describe, expect, it, vi, beforeEach } from "vitest";
import { InMemoryMemoryAdapter } from "../../memory/memory-adapter-inmemory";
import { makeService, draft } from "../../memory/__tests__/harness";
import type { MemoryRecord } from "../../memory/types";
import { selectSummarySources, SUMMARY_TAG, summaryInput } from "../summary";

const gateway = vi.hoisted(() => ({ stream: vi.fn() }));
vi.mock("@lovable.dev/ai-gateway", () => ({ streamResponse: gateway.stream, GatewayError: class extends Error {} }));
import { generateMemorySummary } from "../summary.server";

async function approved(): Promise<MemoryRecord> {
  const service = makeService(new InMemoryMemoryAdapter());
  const candidate = await service.proposeCandidate(draft({ visibility: "externally-shareable" }), { kind: "model", modelId: "test", runtime: "cloud" });
  return service.approveCandidate(candidate.id, { mode: "strict" });
}
const now = "2026-01-02T00:00:00.000Z";

describe("Shared pool summary selection", () => {
  it("includes explicitly approved active shareable memories", async () => {
    const record = await approved();
    expect(selectSummarySources([record], now).sources.map(r => r.id)).toEqual([record.id]);
  });
  it("excludes every non-active status", async () => {
    const record = await approved();
    for (const status of ["pending", "forgotten", "rejected", "superseded"] as const) {
      expect(selectSummarySources([{ ...record, status }], now).sources).toEqual([]);
    }
  });
  it("excludes private memories and histories containing private versions", async () => {
    const record = await approved();
    const privateVersion = { ...record, id: "private-version", visibility: "syncable" as const };
    expect(selectSummarySources([record, privateVersion], now).sources).toEqual([]);
    expect(selectSummarySources([{ ...record, visibility: "local-only" }], now).sources).toEqual([]);
  });
  it("does not recursively summarize previously generated summaries", async () => {
    expect(selectSummarySources([{ ...await approved(), tags: [SUMMARY_TAG] }], now).sources).toEqual([]);
  });
  it("does not count old approvals, future approvals, creation or sharing as new approval", async () => {
    const record = await approved();
    expect(selectSummarySources([record], "2026-01-10T00:00:00.000Z").sources).toEqual([]);
    expect(selectSummarySources([record], "2025-12-31T00:00:00.000Z").sources).toEqual([]);
    const capturedOnly = { ...record, provenance: { ...record.provenance, events: record.provenance.events.filter(e => e.action !== "approved") } };
    expect(selectSummarySources([capturedOnly], now).sources).toEqual([]);
    expect(selectSummarySources([{ ...record, createdAt: now }], now).sources).toEqual([]);
  });
  it("bounds source count and preserves deterministic tie breaking", async () => {
    const record = await approved();
    const records = Array.from({ length: 25 }, (_, i) => ({ ...record, id: `mem_${String(i).padStart(2, "0")}`, lineageId: `lin_${i}` }));
    const result = selectSummarySources(records.reverse(), now);
    expect(result.eligibleCount).toBe(25);
    expect(result.sources).toHaveLength(20);
    expect(result.sources[0]?.id).toBe("mem_00");
  });
  it("bounds source content without truncating individual records", async () => {
    const record = await approved();
    const records = Array.from({ length: 5 }, (_, i) => ({ ...record, id: `mem_${i}`, lineageId: `lin_${i}`, content: "x".repeat(20_000) }));
    const result = selectSummarySources(records, now);
    expect(result.sources).toHaveLength(2);
    expect(result.sources.every(r => r.content.length === 20_000)).toBe(true);
  });
  it("passes scope and source IDs as data, not provenance or unrelated records", async () => {
    const record = await approved();
    expect(JSON.parse(summaryInput([record]))).toEqual([{ id: record.id, title: record.title, content: record.content, scope: record.scope }]);
  });
  it("stores generated summaries as pending and excludes them from recall until approval", async () => {
    const service = makeService(new InMemoryMemoryAdapter());
    const summary = await service.proposeCandidate(draft({ type: "summary", visibility: "externally-shareable", tags: [SUMMARY_TAG] }), { kind: "model", modelId: "openai/gpt-6-astra", runtime: "cloud" });
    expect(summary.status).toBe("pending");
    expect(await service.recall()).toEqual([]);
    await service.approveCandidate(summary.id, { mode: "strict" });
    expect((await service.recall()).map(hit => hit.record.id)).toEqual([summary.id]);
  });
});

describe("Gateway completion handling", () => {
  beforeEach(() => { gateway.stream.mockReset(); });
  function stream(events: unknown[]) {
    gateway.stream.mockResolvedValue((async function* () { for (const event of events) yield event; })());
  }
  it("returns only a completed streamed summary", async () => {
    stream([{ type: "response.output_text.delta", delta: "Concise summary." }, { type: "response.completed", response: { status: "completed" } }]);
    expect(await generateMemorySummary([await approved()])).toBe("Concise summary.");
    expect(gateway.stream.mock.calls[0]?.[0].model).toBe("openai/gpt-6-astra");
  });
  it("rejects incomplete output rather than persisting partial text", async () => {
    stream([{ type: "response.output_text.delta", delta: "Partial" }, { type: "response.incomplete" }]);
    await expect(generateMemorySummary([await approved()])).rejects.toThrow("complete");
  });
  it("discards refused output even when the stream completes", async () => {
    stream([{ type: "response.refusal.delta", delta: "No" }, { type: "response.output_text.delta", delta: "Partial" }, { type: "response.completed", response: { status: "completed" } }]);
    await expect(generateMemorySummary([await approved()])).rejects.toThrow("declined");
  });
  it("does not replay a failed generation", async () => {
    gateway.stream.mockRejectedValue(new Error("Unknown outcome"));
    await expect(generateMemorySummary([await approved()])).rejects.toThrow("Unknown outcome");
    expect(gateway.stream).toHaveBeenCalledTimes(1);
  });
});