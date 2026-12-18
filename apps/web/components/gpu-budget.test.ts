import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * iOS WebKit kills a tab whose GPU surfaces get too big, and the page then shows "A problem
 * repeatedly occurred". Large CSS blurs allocate an offscreen texture each, so these are the
 * ones this site must not bring back. They are source checks because the failure only shows on
 * a phone, never in a unit test of behaviour.
 */
const root = new URL("../", import.meta.url).pathname;
const read = (path: string) => readFileSync(join(root, path), "utf8");

function sources(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`;
    if (statSync(join(root, rel)).isDirectory()) return sources(rel);
    return /\.(tsx|css)$/.test(name) ? [rel] : [];
  });
}

describe("GPU budget for phones", () => {
  it("keeps the ambient background free of CSS filters", () => {
    expect(read("components/site/ambient-background.tsx")).not.toMatch(/\bblur-/);
  });

  it("never hides server-rendered content behind a data-reveal gate", () => {
    const gated = [...sources("components"), ...sources("app")].filter((file) =>
      /data-reveal/.test(read(file)),
    );
    expect(gated).toEqual([]);
  });

  it("uses no backdrop blur wider than 24px on any surface", () => {
    const heavy = [...sources("components"), ...sources("app")].filter((file) =>
      /backdrop-blur-(2xl|3xl)|backdrop-blur-\[/.test(read(file)),
    );
    expect(heavy).toEqual([]);
  });
});
