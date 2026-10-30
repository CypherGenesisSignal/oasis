import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { MEMORY_TYPES } from "../../memory/types";
import { memoryScopeSchema } from "../../memory/validation";
import { callMemory } from "../call";
export default defineTool({
  name: "oasis_propose", title: "Propose memory for review",
  description: "Submit a candidate attributed to the authenticated client; only the owner may approve it.",
  inputSchema: { title: z.string().min(1).max(200), content: z.string().min(1).max(20000), type: z.enum(MEMORY_TYPES), scope: memoryScopeSchema, tags: z.array(z.string().min(1).max(60)).max(50).default([]), sourceConfidence: z.number().min(0).max(1).default(0.9), proposedAgainstId: z.string().max(150).optional() },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: ({ proposedAgainstId, ...draft }, ctx) => callMemory(ctx, "propose", { draft: { ...draft, visibility: "externally-shareable" }, ...(proposedAgainstId ? { proposedAgainstId } : {}) }),
});