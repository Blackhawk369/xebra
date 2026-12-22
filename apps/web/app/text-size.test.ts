import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Nothing on the send card, the review screen or the boarding pass, and no prose table heading, may be
 * set below 12 px: smaller text is hard to read for older people and on cheap phones. Sizes written
 * in `rem` or `px` are checked, both as `font-size` and inside the `font` shorthand. Sizes in `em` are
 * relative to their parent, so they are not read here.
 */

const MIN_PX = 12;

function sizes(file: string): Array<{ line: number; px: number; text: string }> {
  const css = readFileSync(new URL(file, import.meta.url), "utf8");
  const found: Array<{ line: number; px: number; text: string }> = [];
  css.split("\n").forEach((text, i) => {
    // `font-size: 0.75rem;` and `font: 600 0.75rem var(--mono)`: the size is the first length after any weight.
    const match =
      /font-size:\s*([\d.]+)(rem|px)\b/.exec(text) ??
      /\bfont:\s*(?:[a-z0-9]+\s+)*?([\d.]+)(rem|px)\b/.exec(text);
    if (match?.[1] && match[2])
      found.push({
        line: i + 1,
        px: Number(match[1]) * (match[2] === "rem" ? 16 : 1),
        text: text.trim(),
      });
  });
  return found;
}

describe("smallest text", () => {
  it.each([
    ["./send-ui.css", 40],
    ["./globals.css", 8],
  ] as const)("%s sets nothing below 12 px", (file, atLeast) => {
    const all = sizes(file);
    // The scan has to find the declarations it is looking for, or an empty result proves nothing.
    expect(all.length).toBeGreaterThan(atLeast);
    const small = all
      .filter((s) => s.px < MIN_PX)
      .map((s) => `${file}:${s.line}  ${s.px}px  ${s.text}`);
    expect(small).toEqual([]);
  });

  it("reads the font shorthand the boarding pass labels use", () => {
    const labels = sizes("./send-ui.css").filter((s) => /^font: 600 0\.75rem/.test(s.text));
    expect(labels.length).toBeGreaterThanOrEqual(2);
  });
});
