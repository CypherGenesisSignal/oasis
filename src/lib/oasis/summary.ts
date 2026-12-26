import type { MemoryRecord } from "../memory/types";

export const SUMMARY_TAG = "oasis-ai-summary";
export const SUMMARY_MODEL = "openai/gpt-6-astra";
const WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Only explicit, recent approvals of the current revision; never re-summarize summaries. */
export function selectSummarySources(records: MemoryRecord[], now: string) {
  const end = Date.parse(now);
  const privateLineages = new Set(records.filter(r => r.visibility !== "externally-shareable").map(r => r.lineageId));
  const eligible = records.flatMap(record => {
    if (record.status !== "active" || privateLineages.has(record.lineageId) || record.tags.includes(SUMMARY_TAG)) return [];
    const approvals = record.provenance.events.filter(e => e.action === "approved" && Date.parse(e.recordedAt) >= Date.parse(record.createdAt));
    const approvedAt = Math.max(...approvals.map(e => Date.parse(e.recordedAt)));
    return approvedAt >= end - WINDOW_MS && approvedAt <= end ? [{ record, approvedAt }] : [];
  }).sort((a, b) => b.approvedAt - a.approvedAt || (a.record.id < b.record.id ? -1 : a.record.id > b.record.id ? 1 : 0));
  const sources: MemoryRecord[] = [];
  let characters = 0;
  for (const { record } of eligible) {
    const size = JSON.stringify({ id: record.id, title: record.title, content: record.content, scope: record.scope }).length;
    if (sources.length === 20 || characters + size > 60_000) break;
    sources.push(record);
    characters += size;
  }
  return { sources, eligibleCount: eligible.length };
}

export function summaryInput(records: MemoryRecord[]) {
  return JSON.stringify(records.map(({ id, title, content, scope }) => ({ id, title, content, scope })));
}