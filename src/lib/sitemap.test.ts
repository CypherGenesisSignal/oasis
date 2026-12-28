import { createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { sitemapStaticPaths, sitemapXML } from "./sitemap";

describe("public sitemap boundaries", () => {
  it("includes the public homepage but excludes sign-in, consent, and integration endpoints", () => {
    const root = createRootRoute({ staticData: { sitemap: false } });
    const home = createRoute({ getParentRoute: () => root, path: "/", staticData: { sitemap: true } });
    const excluded = ["auth", ".lovable/oauth/consent", "mcp", "api/public/oasis"].map((path) =>
      createRoute({ getParentRoute: () => root, path, staticData: { sitemap: false } }),
    );
    const router = createRouter({ routeTree: root.addChildren([home, ...excluded]) });
    const paths = sitemapStaticPaths(router);
    expect(paths).toEqual(["/"]);
    expect(sitemapXML("https://zerogrey.lovable.app", paths.map((path) => ({ path })))).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://zerogrey.lovable.app/</loc></url></urlset>',
    );
  });
});