import { it, expect } from "vitest";
import { oauthReturnPath } from "../../oauth-return-path";
it("preserves the complete consent return URL", () => {
  expect(oauthReturnPath("/.lovable/oauth/consent?authorization_id=abc#review")).toBe("/.lovable/oauth/consent?authorization_id=abc#review");
});
it("rejects external and backslash return destinations", () => {
  expect(oauthReturnPath("//outside.invalid")).toBe("/");
  expect(oauthReturnPath("/\\outside.invalid")).toBe("/");
});