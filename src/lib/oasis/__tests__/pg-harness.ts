import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

/**
 * Real Postgres (PGlite, in-process) loaded with the project's own migration
 * files, so the database guards are executed rather than assumed.
 *
 * Stubbed, and therefore NOT verified here: the platform's auth schema
 * (auth.uid / auth.jwt read a session setting instead of a verified token)
 * and the real OAuth flow.
 */
const MIGRATIONS = join(process.cwd(), "drizzle", "migrations");

const PLATFORM_STUBS = `
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(auth.jwt()->>'sub', '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated, anon;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO authenticated, anon;
GRANT USAGE ON SCHEMA public TO authenticated, anon;
`;

export interface Caller { sub: string; clientId?: string }
export type RpcResult<T> = { data: T; error: null } | { data: null; error: { message: string } };

export interface DatabaseOptions {
  /** Load only the first N migration files (to compare against an earlier revision). */
  migrations?: number;
  /** Extra SQL to run after the migration files (a change not yet in the folder). */
  extraSql?: string;
}

export async function createDatabase(options: DatabaseOptions = {}): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(PLATFORM_STUBS);
  const files = readdirSync(MIGRATIONS).filter((name) => name.endsWith(".sql")).sort();
  for (const file of files.slice(0, options.migrations ?? files.length)) await db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
  // OASIS_PENDING_SQL lets a database change be exercised before it is applied.
  const pending = process.env["OASIS_PENDING_SQL"];
  if (pending && options.migrations === undefined) await db.exec(readFileSync(pending, "utf8"));
  if (options.extraSql) await db.exec(options.extraSql);
  return db;
}

/** Runs one statement as the `authenticated` role with the caller's claims, like the Data API does. */
export async function as<T>(db: PGlite, caller: Caller, sql: string, params: unknown[] = []): Promise<RpcResult<T>> {
  const claims = JSON.stringify({ sub: caller.sub, role: "authenticated", ...(caller.clientId ? { client_id: caller.clientId } : {}) });
  try {
    return await db.transaction(async (tx) => {
      await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [claims]);
      await tx.exec("SET LOCAL ROLE authenticated");
      const result = await tx.query<{ value: T }>(sql, params);
      return { data: (result.rows[0]?.value ?? null) as T, error: null };
    });
  } catch (error) {
    return { data: null, error: { message: error instanceof Error ? error.message : String(error) } };
  }
}

export async function rows<T>(db: PGlite, caller: Caller, sql: string, params: unknown[] = []): Promise<T[]> {
  const claims = JSON.stringify({ sub: caller.sub, role: "authenticated", ...(caller.clientId ? { client_id: caller.clientId } : {}) });
  return db.transaction(async (tx) => {
    await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [claims]);
    await tx.exec("SET LOCAL ROLE authenticated");
    return (await tx.query<T>(sql, params)).rows;
  });
}

/** The two RPCs, shaped like the client the shared facade expects. */
export function rpcClient(db: PGlite, caller: Caller) {
  return {
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === "oasis_snapshot") return as(db, caller, "SELECT public.oasis_snapshot($1) AS value", [args["_permission"] ?? "read"]);
      if (name === "oasis_commit") return as(db, caller, "SELECT public.oasis_commit($1::bigint, $2::jsonb, $3) AS value", [args["_version"], JSON.stringify(args["_records"]), args["_operation"]]);
      return { data: null, error: { message: `unknown rpc ${name}` } };
    },
  };
}
