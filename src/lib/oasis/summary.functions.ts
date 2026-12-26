import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { memoryRecordSchema } from "../memory/validation";
import type { MemoryRecord } from "../memory/types";
import { executeShared } from "./shared-service";
import { OasisError } from "./protocol";
import { selectSummarySources, SUMMARY_MODEL, SUMMARY_TAG } from "./summary";

const archiveSchema = z.object({ records: z.array(memoryRecordSchema) });

export const summarizeSharedMemories = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    setResponseHeader("Cache-Control", "no-store");
    if (context.claims["client_id"]) throw new OasisError("FORBIDDEN", "Only the owner can generate pool summaries.", 403);
    const actor = { userId: context.userId };
    const snapshot = await executeShared(context.supabase, actor, "export", {});
    const records = archiveSchema.parse(snapshot.result).records as MemoryRecord[];
    const { sources, eligibleCount } = selectSummarySources(records, new Date().toISOString());
    if (!sources.length) return { kind: "empty" as const, message: "No newly approved, fully shareable memories in the last seven days." };
    const { generateMemorySummary, summaryFailure } = await import("./summary.server");
    let summary: string;
    try { summary = await generateMemorySummary(sources); }
    catch (error) { return { kind: "error" as const, message: summaryFailure(error) }; }
    // Revalidate after inference: forgotten, edited or unshared sources must not be saved as a new shared candidate.
    const fresh = await executeShared(context.supabase, actor, "export", {});
    const current = selectSummarySources(archiveSchema.parse(fresh.result).records as MemoryRecord[], new Date().toISOString()).sources;
    if (sources.some(source => !current.some(record => record.id === source.id && record.content === source.content && record.title === source.title))) {
      return { kind: "error" as const, message: "Source memories changed while the AI was working. Nothing was saved. Review the pool before generating again." };
    }
    const content = `${summary}\n\nSource memories (approved in the last seven days):\n${sources.map(r => `${r.id}: ${r.title}`).join("\n")}`;
    const saved = await executeShared(context.supabase, actor, "propose", {
      draft: { title: "Newly approved memories: summary", content, type: "summary", scope: { kind: "personal" }, tags: [SUMMARY_TAG], sourceConfidence: 0.5, visibility: "externally-shareable" },
      modelId: SUMMARY_MODEL, runtime: "cloud",
    });
    return { kind: "saved" as const, record: memoryRecordSchema.parse(saved.result), sourceCount: sources.length, eligibleCount, version: saved.version };
  });