import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { executeShared } from "./shared-service";
import { operationSchema, OasisError } from "./protocol";

export const sharedOperation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(operationSchema)
  .handler(async ({ data, context }) => {
    const clientId = typeof context.claims["client_id"] === "string" ? context.claims["client_id"] : undefined;
    return executeShared(context.supabase, { userId: context.userId, ...(clientId ? { clientId } : {}) }, data.operation, data.payload);
  });

const grantSchema = z.object({ clientId: z.string().min(1).max(200), label: z.string().min(1).max(120), permissions: z.array(z.enum(["read", "propose", "revise", "revoke"])).max(4), revoked: z.boolean() }).strict();
export const listClients = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    if (context.claims["client_id"]) throw new OasisError("FORBIDDEN", "Owner access required.", 403);
    const pool = await executeShared(context.supabase, { userId: context.userId }, "stats", {});
    const { data, error } = await context.supabase.from("oasis_client_grants").select("*").eq("pool_id", pool.poolId).order("created_at");
    if (error) throw new Error("Could not load clients.");
    return { poolId: pool.poolId, clients: data ?? [] };
  });
const registerSchema = z.object({ clientId: z.string().min(1).max(200), label: z.string().min(1).max(120) }).strict();
/**
 * Called after the owner approves a connection. A client seen for the first time
 * gets read and propose. A client that already has a grant keeps it exactly as
 * the owner left it: narrowed, widened or revoked. Consent never changes it.
 */
export const registerClient = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(registerSchema)
  .handler(async ({ data, context }) => {
    if (context.claims["client_id"]) throw new OasisError("FORBIDDEN", "Owner access required.", 403);
    const pool = await executeShared(context.supabase, { userId: context.userId }, "stats", {});
    const { error } = await context.supabase.from("oasis_client_grants").upsert(
      { pool_id: pool.poolId, client_id: data.clientId, label: data.label, permissions: ["read", "propose"], revoked: false },
      { onConflict: "pool_id,client_id", ignoreDuplicates: true },
    );
    if (error) throw new Error("Could not save client permissions.");
    return { saved: true };
  });
export const saveClient = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(grantSchema)
  .handler(async ({ data, context }) => {
    if (context.claims["client_id"]) throw new OasisError("FORBIDDEN", "Owner access required.", 403);
    const pool = await executeShared(context.supabase, { userId: context.userId }, "stats", {});
    const { error } = await context.supabase.from("oasis_client_grants").upsert({ pool_id: pool.poolId, client_id: data.clientId, label: data.label, permissions: data.permissions, revoked: data.revoked });
    if (error) throw new Error("Could not save client permissions.");
    return { saved: true };
  });