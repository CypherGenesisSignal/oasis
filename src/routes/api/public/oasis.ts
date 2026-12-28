import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { operationSchema, OasisError } from "@/lib/oasis/protocol";
import { executeShared } from "@/lib/oasis/shared-service";
import { ZodError } from "zod";
export const Route = createFileRoute("/api/public/oasis")({
  staticData: { sitemap: false }, server: { handlers: {
  POST: async ({ request }) => {
    const headers = { "Cache-Control": "no-store" };
    try {
      const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
      const url = process.env["SUPABASE_URL"];
      const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
      if (!token) return Response.json({ error: { code: "UNAUTHORIZED", message: "OAuth authorization required." } }, { status: 401, headers });
      if (!url || !key) throw new Error("Unavailable");
      const db = createClient<Database>(url, key, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } });
      const verified = await db.auth.getClaims(token);
      const claims = verified.data?.claims;
      if (verified.error || !claims?.sub || typeof claims["client_id"] !== "string") return Response.json({ error: { code: "UNAUTHORIZED", message: "OAuth client token required." } }, { status: 401, headers });
      if (Number(request.headers.get("content-length") ?? 0) > 100000) throw new OasisError("TOO_LARGE", "Request too large.", 413);
      const text = await request.text();
      if (text.length > 100000) throw new OasisError("TOO_LARGE", "Request too large.", 413);
      const input = operationSchema.parse(JSON.parse(text));
      return Response.json({ ok: true, ...await executeShared(db, { userId: claims.sub, clientId: claims["client_id"] }, input.operation, input.payload) }, { headers });
    } catch (error) {
      const status = error instanceof OasisError ? error.status : error instanceof ZodError || error instanceof SyntaxError ? 400 : 500;
      return Response.json({ ok: false, error: { code: error instanceof OasisError ? error.code : status === 400 ? "INVALID_INPUT" : "OPERATION_FAILED", message: error instanceof OasisError ? error.message : "The memory operation could not be completed." } }, { status, headers });
    }
  },
} } });