import { describe, expect, it, vi } from "vitest";

// The sitemap read from the pages the site really writes, not from stand-ins: a hub is in it
// because it is a written page with no route of its own, so this checks that by building them.
vi.mock("../lib/seo/live", async () => {
  const { buildDocs } = await import("../lib/seo/docs");
  const { offeredRoutes } = await import("../lib/seo/routes");
  const routes = offeredRoutes(null, {
    arcEnabled: false,
    stellarSendsTo: [],
    evmRoutes: { arcSendsTo: [], arcReceivesFrom: [] },
    useWrapper: false,
    solanaSendsTo: ["stellar", "base"],
    aptosSendsTo: ["stellar", "solana", "base"],
  });
  return { getDocs: async () => buildDocs(routes, false) };
});

const { default: sitemap } = await import("./sitemap");

describe("the sitemap and the hub pages", () => {
  it("lists the Solana and Aptos hubs, once each", async () => {
    const urls = (await sitemap()).map((entry) => entry.url);
    for (const path of ["/usdc-from-solana", "/usdc-from-aptos"]) {
      expect(
        urls.filter((u) => u.endsWith(path)),
        path,
      ).toHaveLength(1);
    }
  });

  it("lists them with the written pages' priority, not as a route", async () => {
    const entries = await sitemap();
    for (const path of ["/usdc-from-solana", "/usdc-from-aptos"]) {
      const entry = entries.find((e) => e.url.endsWith(path));
      expect(entry?.priority, path).toBe(0.8);
      expect(entry?.changeFrequency, path).toBe("monthly");
    }
  });

  it("lists the routes each hub links to", async () => {
    const urls = (await sitemap()).map((entry) => entry.url);
    for (const slug of ["solana-to-stellar", "solana-to-base", "aptos-to-solana"]) {
      expect(
        urls.some((u) => u.endsWith(`/bridge/${slug}`)),
        slug,
      ).toBe(true);
    }
  });
});
