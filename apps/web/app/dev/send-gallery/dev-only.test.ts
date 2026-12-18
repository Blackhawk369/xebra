import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const originalNodeEnv = process.env.NODE_ENV;

afterEach(() => {
  vi.resetModules();
  (process.env as Record<string, string | undefined>).NODE_ENV = originalNodeEnv;
});

describe("dev-only send gallery route (#395)", () => {
  it("enables .dev.tsx pageExtension only when NODE_ENV === 'development'", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    vi.resetModules();
    const prodConfig = (await import("../../../next.config")).default;
    expect(prodConfig.pageExtensions).not.toContain("dev.tsx");

    (process.env as Record<string, string | undefined>).NODE_ENV = "development";
    vi.resetModules();
    const devConfig = (await import("../../../next.config")).default;
    expect(devConfig.pageExtensions).toContain("dev.tsx");
  });

  it("has no page.tsx file so production next build never emits /dev/send-gallery", () => {
    const dir = resolve(process.cwd(), "app/dev/send-gallery");
    expect(existsSync(resolve(dir, "page.dev.tsx"))).toBe(true);
    expect(existsSync(resolve(dir, "page.tsx"))).toBe(false);

    // When a production build output is present, prove its route manifest omits /dev/send-gallery.
    for (const dist of [".next-build", ".next"]) {
      const manifestPath = resolve(process.cwd(), dist, "app-path-routes-manifest.json");
      if (!existsSync(manifestPath)) continue;
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, string>;
      const routes = [...Object.keys(manifest), ...Object.values(manifest)];
      expect(routes.some((r) => r.includes("send-gallery"))).toBe(false);
    }
  });
});
