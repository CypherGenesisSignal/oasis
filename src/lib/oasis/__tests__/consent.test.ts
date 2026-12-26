import { describe, expect, it } from "vitest";
import { resolveConsent } from "../consent";

describe("connection consent ordering", () => {
  it("saves permissions before handing back the return address", async () => {
    const order: string[] = [];
    const outcome = await resolveConsent(true, {
      decide: async () => { order.push("decide"); return "https://client.example/cb"; },
      saveGrant: async () => { order.push("grant"); },
    });
    expect(order).toEqual(["decide", "grant"]);
    expect(outcome).toEqual({ status: "done", target: "https://client.example/cb" });
  });

  it("never saves permissions when the connection is denied", async () => {
    let saved = 0;
    const outcome = await resolveConsent(false, { decide: async () => "https://client.example/cb", saveGrant: async () => { saved++; } });
    expect(saved).toBe(0);
    expect(outcome.status).toBe("done");
  });

  it("never saves permissions when the approval itself fails", async () => {
    let saved = 0;
    await expect(resolveConsent(true, { decide: async () => { throw new Error("nope"); }, saveGrant: async () => { saved++; } })).rejects.toThrow("nope");
    expect(saved).toBe(0);
  });

  it("retries a failed save once, then reports it instead of continuing silently", async () => {
    let calls = 0;
    const recovered = await resolveConsent(true, { decide: async () => "t", saveGrant: async () => { if (++calls === 1) throw new Error("blip"); } });
    expect(recovered.status).toBe("done");
    expect(calls).toBe(2);
    const failed = await resolveConsent(true, { decide: async () => "t", saveGrant: async () => { throw new Error("down"); } });
    expect(failed).toEqual({ status: "grant-failed", target: "t" });
  });
});
