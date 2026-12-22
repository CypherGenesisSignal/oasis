import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { MEMORY_TYPES } from "../../memory/types";
import { memoryScopeSchema, MODEL_DEFAULT_SOURCE_CONFIDENCE } from "../../memory/validation";
import { callMemory } from "../call";
export default defineTool({
  name: "oasis_propose", title: "Propose memory for review",
  description: "Submit a candidate attributed to the authenticated client; only the owner may approve it.",
  inputSchema: { title: z.string().min(1).max(200), content: z.string().min(1).max(20000), type: z.enum(MEMORY_TYPES), scope: memoryScopeSchema, tags: z.array(z.string().min(1).max(60)).max(50).default([]), sourceConfidence: z.number().min(0).max(1).default(MODEL_DEFAULT_SOURCE_CONFIDENCE).describe("How sure the proposing model is, from 0 to 1."), proposedAgainstId: z.string().max(150).optional() },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: ({ proposedAgainstId, ...draft }, ctx) => callMemory(ctx, "propose", { draft: { ...draft, visibility: "externally-shareable" }, ...(proposedAgainstId ? { proposedAgainstId } : {}) }),
});