import { describe, it, expect } from "vitest";
import { executeShared } from "../shared-service";
import { InMemoryMemoryAdapter } from "../../memory/memory-adapter-inmemory";
import { makeService, draft } from "../../memory/__tests__/harness";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

/** Transport double: these tests do not claim a real OAuth/database connection. */
async function store() {
  const service = makeService(new InMemoryMemoryAdapter());
  await service.createUserMemory(draft({ title: "Shared approved", visibility: "externally-shareable" }));
  let records = (await service.exportArchive()).records;
  let version = 0;
  const db = { rpc: async (name: string, args: { _version?: number; _records?: typeof records }) => {
    if (name === "oasis_commit") {
      if (args._version !== version) return { data: null, error: { message: "CONCURRENT_MODIFICATION" } };
      records = args._records ?? records; version++;
    }
    return { data: { id: "pool-test", version, records: structuredClone(records), permissions: ["read", "propose", "revise", "revoke"] }, error: null };
  } } as unknown as SupabaseClient<Database>;
  return db;
}
describe("shared canonical facade (transport double)", () => {
  it("independent clients read the same approved ID", async () => {
    const db = await store();
    const a = await executeShared(db, { userId: "owner", clientId: "a" }, "recall", {});
    const b = await executeShared(db, { userId: "owner", clientId: "b" }, "recall", {});
    expect(a.result).toEqual(b.result);
    expect(JSON.stringify(a.result)).toContain("mem_test0001");
  });
  it("two separate proposals remain pending in the same store", async () => {
    const db = await store();
    const a = await executeShared(db, { userId: "owner", clientId: "a" }, "propose", { draft: draft({ visibility: "externally-shareable", title: "Proposal A" }) });
    const b = await executeShared(db, { userId: "owner", clientId: "b" }, "propose", { draft: draft({ visibility: "externally-shareable", title: "Proposal B" }) });
    expect(a.result).toMatchObject({ status: "pending" }); expect(b.result).toMatchObject({ status: "pending" });
    const browse = await executeShared(db, { userId: "owner" }, "search", { statuses: ["pending"] });
    expect(browse.result).toHaveLength(2);
  });
  it("ignores supplied model identity for trusted client attribution", async () => {
    const db = await store();
    const output = await executeShared(db, { userId: "owner", clientId: "verified-client" }, "propose", { draft: draft({ visibility: "externally-shareable" }), modelId: "owner" });
    expect(output.result).toMatchObject({ provenance: { originating: { origin: { kind: "model", modelId: "oauth:verified-client" } } } });
  });
  it("external revision creates pending intent rather than active replacement", async () => {
    const db = await store();
    const output = await executeShared(db, { userId: "owner", clientId: "a" }, "revise", { id: "mem_test0001", patch: { title: "Suggested revision" } });
    expect(output.result).toMatchObject({ status: "pending", proposedAgainstId: "mem_test0001" });
  });
});