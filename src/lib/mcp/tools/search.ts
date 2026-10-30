import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { callMemory } from "../call";
export default defineTool({
  name: "oasis_search", title: "Search approved memories",
  description: "Retrieve approved externally-shareable memories using deterministic lexical recall.",
  inputSchema: { text: z.string().max(2000).optional(), limit: z.number().int().min(1).max(100).default(50) },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: (input, ctx) => callMemory(ctx, "recall", input),
});