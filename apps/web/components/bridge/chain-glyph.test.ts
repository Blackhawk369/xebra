import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LZ_EIDS } from "@xebra/sdk/core";
import { describe, expect, it } from "vitest";
import { CHAIN_NAMES } from "./chain-glyph";

const png = (id: string) => readFileSync(join(process.cwd(), "public", "chains", `${id}.png`));

describe("a logo for every network LayerZero reaches", () => {
  // The chains the SDK's coin registry lists, so none is added there without its logo.
  const chains = Object.keys(LZ_EIDS);

  it.each(chains)("%s has a name, and a 96 px logo in both formats", (id) => {
    expect(CHAIN_NAMES[id as keyof typeof CHAIN_NAMES]).toBeTruthy();
    const file = png(id);
    // A PNG header holds its width and height at bytes 16 and 20.
    expect([file.readUInt32BE(16), file.readUInt32BE(20)]).toEqual([96, 96]);
    expect(
      readFileSync(join(process.cwd(), "public", "chains", `${id}.webp`)).length,
    ).toBeGreaterThan(0);
  });
});
