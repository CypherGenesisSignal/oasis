import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { callMemory } from "../call";
export default defineTool({
  name: "oasis_history", title: "Read memory history",
  description: "Read the shareable lineage and provenance of a currently approved memory.",
  inputSchema: { id: z.string().min(1).max(150) },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: (input, ctx) => callMemory(ctx, "lineage", input),
});