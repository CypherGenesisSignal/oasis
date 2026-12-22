import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { MemoryRecord, RecalledMemory } from "../../memory/types";
import { draft } from "../../memory/__tests__/harness";
import { executeShared } from "../shared-service";
import { createDatabase, rows, rpcClient, type Caller } from "./pg-harness";

/**
 * The project's real migration files running in real Postgres (PGlite).
 * Executed here: oasis_snapshot, oasis_commit, the oasis_validate_pool trigger
 * and the row-level security policies.
 * Not executed here: the hosted auth service and a real OAuth exchange. Caller
 * identity is injected the way the Data API presents verified claims.
 */
type Snapshot = { id: string; version: number; records: MemoryRecord[]; permissions: string[] };

let db: PGlite;
let seq = 0;
const newOwner = (): Caller => ({ sub: `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}` });
const clientOf = (owner: Caller, clientId: string): Caller => ({ sub: owner.sub, clientId });
const facade = (caller: Caller) => rpcClient(db, caller) as unknown as SupabaseClient<Database>;
const actor = (caller: Caller) => ({ userId: caller.sub, ...(caller.clientId ? { clientId: caller.clientId } : {}) });
const run = (caller: Caller, operation: Parameters<typeof executeShared>[2], payload: unknown = {}) => executeShared(facade(caller), actor(caller), operation, payload);
async function snapshot(caller: Caller, permission = "read"): Promise<Snapshot> {
  const { data, error } = await rpcClient(db, caller).rpc("oasis_snapshot", { _permission: permission });
  if (error) throw new Error(error.message);
  return data as Snapshot;
}
const commit = (caller: Caller, version: number, records: unknown[], operation: string) => rpcClient(db, caller).rpc("oasis_commit", { _version: version, _records: records, _operation: operation });
async function grant(owner: Caller, clientId: string, permissions: string[], revoked = false) {
  await snapshot(owner); // the owner's first read creates their pool
  await rows(db, owner, "INSERT INTO public.oasis_client_grants(pool_id, client_id, label, permissions, revoked) SELECT id, $1, $1, $2::text[], $3 FROM public.oasis_pools RETURNING client_id", [clientId, `{${permissions.join(",")}}`, revoked]);
}
const create = async (owner: Caller, overrides: Parameters<typeof draft>[0] = {}) => (await run(owner, "create", draft({ visibility: "externally-shareable", ...overrides }))).result as unknown as MemoryRecord;
const titles = async (caller: Caller) => ((await run(caller, "recall")).result as unknown as RecalledMemory[]).map((hit) => hit.record.title).sort();

beforeAll(async () => { db = await createDatabase(); }, 120_000);

describe("database guards in real Postgres", () => {
  it("persists an owner write and advances the pool version", async () => {
    const owner = newOwner();
    const record = await create(owner, { title: "Stored" });
    const stored = await snapshot(owner);
    expect(stored.version).toBe(1);
    expect(stored.records.map((r) => r.id)).toEqual([record.id]);
  });

  it("rejects a write made against a stale pool version", async () => {
    const owner = newOwner();
    const before = await snapshot(owner);
    await create(owner);
    const stale = await commit(owner, before.version, [], "create");
    expect(stale.error?.message).toContain("CONCURRENT_MODIFICATION");
    expect((await snapshot(owner)).records).toHaveLength(1);
  });

  it("refuses a client with no grant, a revoked grant, or a missing permission", async () => {
    const owner = newOwner();
    await create(owner);
    await expect(run(clientOf(owner, "stranger"), "recall")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await grant(owner, "revoked", ["read", "propose"], true);
    await expect(run(clientOf(owner, "revoked"), "recall")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await grant(owner, "reader", ["read"]);
    await expect(run(clientOf(owner, "reader"), "propose", { draft: draft({ visibility: "externally-shareable" }) })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await titles(clientOf(owner, "reader"))).toEqual(["Prefers dark mode"]);
  });

  it("shows a client only histories that are shareable in full, until the owner shares the history", async () => {
    const owner = newOwner();
    await create(owner, { title: "Shareable" });
    await create(owner, { title: "Private", visibility: "local-only" });
    const first = await create(owner, { title: "Was private", visibility: "local-only" });
    const revised = (await run(owner, "revise", { id: first.id, patch: { title: "Now shareable", visibility: "externally-shareable" } })).result as unknown as MemoryRecord;
    await grant(owner, "reader", ["read"]);
    const reader = clientOf(owner, "reader");

    // The active revision is shareable, but its older revision is not.
    expect(await titles(reader)).toEqual(["Shareable"]);
    await expect(run(reader, "share", { id: revised.lineageId })).rejects.toMatchObject({ code: "FORBIDDEN" });

    await run(owner, "share", { id: revised.lineageId });
    expect(await titles(reader)).toEqual(["Now shareable", "Shareable"]);
    const history = (await snapshot(owner)).records.filter((r) => r.lineageId === revised.lineageId);
    expect(history.every((r) => r.visibility === "externally-shareable")).toBe(true);
    expect(history.find((r) => r.id === first.id)).toMatchObject({ status: "superseded", title: "Was private" });
  });

  it("forces client proposals to pending with verified attribution, even through a direct call", async () => {
    const owner = newOwner();
    const approved = await create(owner);
    await grant(owner, "writer", ["read", "propose"]);
    const writer = clientOf(owner, "writer");

    const proposed = (await run(writer, "propose", { draft: draft({ title: "Suggestion", visibility: "externally-shareable" }), modelId: "owner" })).result as unknown as MemoryRecord;
    expect(proposed).toMatchObject({ status: "pending", provenance: { originating: { origin: { kind: "model", modelId: "oauth:writer" } } } });
    expect(proposed.sourceConfidence).toBe(0.9); // the draft helper states its own confidence

    const visible = await snapshot(writer, "propose");
    const forged = { ...approved, id: "mem_forged", lineageId: "lin_forged", title: "Forged" };
    const asActive = await commit(writer, visible.version, [...visible.records, forged], "propose");
    expect(asActive.error?.message).toContain("FORBIDDEN");

    const { revision: _revision, ...candidate } = forged;
    const asUser = await commit(writer, visible.version, [...visible.records, { ...candidate, status: "pending" }], "propose");
    expect(asUser.error).toBeNull();
    const stored = (await snapshot(owner)).records.find((r) => r.id === "mem_forged");
    expect(stored).toMatchObject({ status: "pending", provenance: { originating: { origin: { kind: "model", modelId: "oauth:writer" } } } });
    expect(stored?.provenance.events).toHaveLength(1);
  });

  it("rejects a client proposal with a missing field in the commit step itself", async () => {
    const owner = newOwner();
    await grant(owner, "writer", ["read", "propose"]);
    const client = clientOf(owner, "writer");
    const good = { id: "mem_direct1", lineageId: "lin_direct1", status: "pending", visibility: "externally-shareable", title: "t", content: "c", type: "fact", tags: [], sourceConfidence: 0.5 };
    const without = (key: keyof typeof good) => Object.fromEntries(Object.entries(good).filter(([k]) => k !== key));
    const attempt = async (record: unknown) => (await commit(client, (await snapshot(client, "propose")).version, [record], "propose")).error?.message;
    // A missing field compares as NULL, which must count as a refusal, not a pass.
    expect(await attempt(without("status"))).toContain("FORBIDDEN");
    expect(await attempt(without("visibility"))).toContain("FORBIDDEN");
    for (const key of ["id", "lineageId", "title", "content", "type", "tags", "sourceConfidence"] as const) expect(await attempt(without(key))).toContain("INVALID_RECORD");
    expect((await snapshot(owner)).records).toHaveLength(0);
  });

  it("reading the client list does not create a pool, and the version is reported after a write", async () => {
    const owner = newOwner();
    expect(await rows(db, owner, "SELECT id FROM public.oasis_pools")).toEqual([]);
    const written = await run(owner, "create", draft());
    expect(written.version).toBe(1);
    expect((await run(owner, "stats")).version).toBe(1);
  });

  it("never lets a client approve, edit an approved record, or act outside its grant by calling the database directly", async () => {
    const owner = newOwner();
    const approved = await create(owner);
    await grant(owner, "writer", ["read", "propose"]);
    const writer = clientOf(owner, "writer");
    const visible = await snapshot(writer, "propose");
    for (const operation of ["approve", "create", "import", "purge", "share", "forget"]) {
      const attempt = await commit(writer, visible.version, visible.records, operation);
      expect(attempt.error?.message, operation).toContain("FORBIDDEN");
    }
    const edited = await commit(writer, visible.version, [{ ...approved, title: "Rewritten" }], "propose");
    expect(edited.error?.message).toContain("FORBIDDEN");
    expect((await snapshot(owner)).records[0]?.title).toBe(approved.title);
  });

  it("lets a client with the revoke grant forget a shareable memory, attributed to that client", async () => {
    const owner = newOwner();
    const approved = await create(owner);
    await grant(owner, "revoker", ["read", "revoke"]);
    await run(clientOf(owner, "revoker"), "forget", { id: approved.id });
    const stored = (await snapshot(owner)).records[0];
    expect(stored).toMatchObject({ status: "forgotten" });
    expect(stored?.provenance.events.at(-1)).toMatchObject({ action: "forgotten", origin: { modelId: "oauth:revoker" } });
  });

  it("refuses owner writes that rewrite history", async () => {
    const owner = newOwner();
    const record = await create(owner);
    const current = await snapshot(owner);
    const event = record.provenance.events[0]!;

    const rewritten = await commit(owner, current.version, [{ ...record, provenance: { ...record.provenance, events: [{ ...event, note: "forged" }] } }], "import");
    expect(rewritten.error?.message).toContain("PROVENANCE_NOT_APPEND_ONLY");
    const shortened = await commit(owner, current.version, [{ ...record, provenance: { ...record.provenance, events: [] } }], "import");
    expect(shortened.error?.message).toContain("PROVENANCE_NOT_APPEND_ONLY");
    const reorigined = await commit(owner, current.version, [{ ...record, provenance: { ...record.provenance, originating: { ...event, origin: { kind: "system" } } } }], "import");
    expect(reorigined.error?.message).toContain("IMMUTABLE_ORIGIN");
    const appended = await commit(owner, current.version, [{ ...record, provenance: { ...record.provenance, events: [event, { ...event, action: "edited" }] } }], "import");
    expect(appended.error).toBeNull();
  });

  it("refuses malformed records, dangling links, duplicates and a second active record", async () => {
    const owner = newOwner();
    const record = await create(owner);
    const { version } = await snapshot(owner);
    const cases: Array<[string, unknown[]]> = [
      ["INVALID_RECORD", [{ ...record, title: 42 }]],
      ["INVALID_RECORD", [{ ...record, status: "pending" }]],
      ["INVALID_LINEAGE_REFERENCE", [{ ...record, supersedesId: "mem_missing" }]],
      ["DUPLICATE_ID", [record, record]],
      ["LINEAGE_ALREADY_ACTIVE", [record, { ...record, id: "mem_second", revision: 2 }]],
      ["DUPLICATE_REVISION", [record, { ...record, id: "mem_second", status: "superseded" }]],
    ];
    for (const [code, records] of cases) {
      const attempt = await commit(owner, version, records, "import");
      expect(attempt.error?.message, code).toContain(code);
    }
    expect((await snapshot(owner)).version).toBe(version);
  });

  it("refuses a pool larger than the size limit", async () => {
    const owner = newOwner();
    const record = await create(owner);
    const bulky = Array.from({ length: 450 }, (_, i) => ({ ...record, id: `mem_big${i}`, lineageId: `lin_big${i}`, content: "x".repeat(20000) }));
    const attempt = await commit(owner, 1, [record, ...bulky], "import");
    expect(attempt.error?.message).toContain("POOL_TOO_LARGE");
  });

  it("keeps pool and grant tables closed to other users and to clients", async () => {
    const owner = newOwner();
    await create(owner);
    await grant(owner, "writer", ["read", "propose"]);
    await grant(owner, "other", ["read"]);
    const count = async (caller: Caller, table: string) => (await rows<{ n: number }>(db, caller, `SELECT count(*)::int AS n FROM public.${table}`))[0]?.n;

    expect(await count(owner, "oasis_pools")).toBe(1);
    expect(await count(owner, "oasis_client_grants")).toBe(2);
    expect(await count(newOwner(), "oasis_pools")).toBe(0);
    expect(await count(newOwner(), "oasis_client_grants")).toBe(0);
    // A client token carries the owner's user id; it still cannot read the pool row or other clients' grants.
    expect(await count(clientOf(owner, "writer"), "oasis_pools")).toBe(0);
    // The self-read policy looks the pool up through the owner-only pool policy, so in
    // practice a client reads no grant rows at all. Fail-closed; nothing depends on it.
    expect(await count(clientOf(owner, "writer"), "oasis_client_grants")).toBe(0);
    await expect(rows(db, clientOf(owner, "writer"), "UPDATE public.oasis_client_grants SET permissions = '{read,propose,revise,revoke}' RETURNING client_id")).resolves.toEqual([]);
    const poolId = (await snapshot(owner)).id;
    await expect(rows(db, clientOf(owner, "writer"), "INSERT INTO public.oasis_client_grants(pool_id, client_id, label) VALUES ($1, 'sneaky', 'sneaky')", [poolId])).rejects.toThrow(/row-level security/);
    await expect(rows(db, newOwner(), "INSERT INTO public.oasis_client_grants(pool_id, client_id, label) VALUES ($1, 'sneaky', 'sneaky')", [poolId])).rejects.toThrow(/row-level security/);
    await expect(rows(db, owner, "UPDATE public.oasis_pools SET records = '[]'::jsonb")).rejects.toThrow(/permission denied/);
  });

  it("stays usable on a pool of 2,000 records", async () => {
    const owner = newOwner();
    const record = await create(owner);
    const many = Array.from({ length: 2000 }, (_, i) => ({ ...record, id: `mem_n${i}`, lineageId: `lin_n${i}`, title: `Memory ${i}` }));
    expect((await commit(owner, 1, many, "import")).error).toBeNull();
    await grant(owner, "writer", ["read", "propose"]);
    const writer = clientOf(owner, "writer");

    const started = performance.now();
    const visible = await snapshot(writer, "propose");
    const read = performance.now();
    const { revision: _revision, ...candidate } = { ...record, id: "mem_candidate", lineageId: "lin_candidate", status: "pending" as const };
    expect((await commit(writer, visible.version, [...visible.records, candidate], "propose")).error).toBeNull();
    const written = performance.now();

    expect(visible.records).toHaveLength(2000);
    console.info(`2,000-record pool: client read ${Math.round(read - started)} ms, client write ${Math.round(written - read)} ms`);
    expect(written - started).toBeLessThan(20_000);
  }, 120_000);
});
