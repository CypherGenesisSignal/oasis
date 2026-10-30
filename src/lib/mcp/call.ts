import { ToolError, type ToolContext } from "@lovable.dev/mcp-js";
import { supabaseForUser } from "./supabase";
import { executeShared } from "../oasis/shared-service";
import { OasisError, type Operation } from "../oasis/protocol";
import { MemoryError } from "../memory/errors";
export async function callMemory(ctx: ToolContext, operation: Operation, payload: unknown) {
  const userId = ctx.getUserId();
  const clientId = ctx.getClientId();
  if (!userId || !clientId) throw new ToolError("OAuth client authorization required.");
  try {
    const output = await executeShared(supabaseForUser(ctx), { userId, clientId }, operation, payload);
    return { content: [{ type: "text" as const, text: JSON.stringify(output) }], structuredContent: output };
  } catch (error) {
    if (error instanceof OasisError) throw new ToolError(`${error.code}: ${error.message}`);
    if (error instanceof MemoryError) throw new ToolError(error.message);
    throw new ToolError("Memory operation failed.");
  }
}