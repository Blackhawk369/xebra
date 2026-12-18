import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "send-ui.css"), "utf8");

describe("send-ui.css focus ring (#371)", () => {
  it("draws a 2 px accent focus ring on .well fields (amount, address, memo)", () => {
    expect(css).toMatch(/\.xs \.well:focus-within\s*\{[^}]*outline:\s*2px solid var\(--accent\)/);
  });

  it("draws a 2 px accent focus ring on the saved receiver name field", () => {
    expect(css).toMatch(
      /\.xs \.rcv-main input:focus\s*\{[^}]*outline:\s*2px solid var\(--accent\)/,
    );
  });

  it("keeps the 2 px red error border on invalid focused wells", () => {
    const focusIdx = css.indexOf(".xs .well:focus-within");
    const badIdx = css.indexOf(".xs .well.bad:focus-within");
    expect(focusIdx).toBeGreaterThan(-1);
    expect(badIdx).toBeGreaterThan(focusIdx);
    expect(css).toMatch(
      /\.xs \.well\.bad:focus-within\s*\{[^}]*border:\s*2px solid var\(--error\)/,
    );
  });
});
