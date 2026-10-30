import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { callMemory } from "../call";
export default defineTool({
  name: "oasis_get", title: "Retrieve approved memory",
  description: "Read an approved externally-shareable memory and its originating provenance.",
  inputSchema: { id: z.string().min(1).max(150) },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: (input, ctx) => callMemory(ctx, "get", input),
});