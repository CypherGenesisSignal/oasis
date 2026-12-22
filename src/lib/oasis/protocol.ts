import { z } from "zod";
import { memoryDraftSchema } from "../memory/validation";
import type { MemoryRecord } from "../memory/types";
import { sameValue } from "../memory/archive";

export const permissions = ["read", "propose", "approve", "revise", "revoke"] as const;
export type Permission = (typeof permissions)[number];
export const querySchema = z.object({
  text: z.string().max(2000).optional(),
  limit: z.number().int().min(1).max(100).default(50),
}).strict();
export const proposalSchema = memoryDraftSchema.strict();
export const operationSchema = z.object({
  operation: z.enum(["recall", "search", "get", "lineage", "stats", "propose", "create", "revise", "approve", "reject", "forget", "restore", "purge", "export", "inspect", "import", "share"]),
  payload: z.unknown().optional(),
}).strict();
export type Operation = z.infer<typeof operationSchema>["operation"];
export type Actor = { userId: string; clientId?: string };
export class OasisError extends Error {
  constructor(public code: string, message: string, public status = 400) { super(message); }
}
export function permissionFor(operation: Operation): Permission {
  if (["propose"].includes(operation)) return "propose";
  if (["create", "approve", "reject", "restore", "import", "share"].includes(operation)) return "approve";
  if (operation === "revise") return "revise";
  if (["forget", "purge"].includes(operation)) return "revoke";
  return "read";
}
export function authorize(actor: Actor, operation: Operation, grants: readonly string[]) {
  if (actor.clientId && ["create", "approve", "reject", "restore", "purge", "export", "inspect", "import", "search", "stats", "share"].includes(operation)) {
    throw new OasisError("FORBIDDEN", "This operation is reserved for the pool owner.", 403);
  }
  if (actor.clientId && !grants.includes(permissionFor(operation))) throw new OasisError("FORBIDDEN", "Client permission is not granted.", 403);
}
export function externallyReadable(record: MemoryRecord) {
  return record.status === "active" && record.visibility === "externally-shareable";
}
export function assertMigrationSafe(incoming: MemoryRecord[], existing: MemoryRecord[]) {
  const stored = new Map(existing.map(r => [r.id, r]));
  for (const record of incoming) {
    const current = stored.get(record.id);
    // Compared by value: the database stores keys in a different order than the browser.
    if (current && !sameValue(current, record)) {
      throw new OasisError("IMPORT_COLLISION", "A stored record with this ID differs; migration cannot overwrite it.", 409);
    }
  }
}