import { readFileSync, readdirSync } from "node:fs";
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

describe("Geist font names (#360)", () => {
  // next/font loads Geist under a generated family name, reached only through --font-geist and
  // --font-geist-mono. A literal "Geist Mono" matches no @font-face, so the browser falls back to
  // the system monospace font.
  const sheets = readdirSync(__dirname)
    .filter((f) => f.endsWith(".css"))
    .map((f) => ({ f, text: readFileSync(resolve(__dirname, f), "utf8") }));
  const declared = new Set(
    sheets.flatMap(({ text }) =>
      [...text.matchAll(/@font-face\s*\{[^}]*font-family:\s*"([^"]+)"/g)].map((m) => m[1]),
    ),
  );

  it("names only Geist families an @font-face in the app declares", () => {
    const named = sheets.flatMap(({ f, text }) =>
      [...text.matchAll(/"(Geist[^"]*)"/g)].map((m) => ({ f, family: m[1] })),
    );
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter(({ family }) => !declared.has(family))).toEqual([]);
  });

  it("reaches Geist Mono in send-ui.css only through --font-geist-mono", () => {
    expect(css).not.toMatch(/"Geist/);
    const mono = css.match(/font(?:-family)?:[^;]*monospace;/g) ?? [];
    expect(mono.length).toBeGreaterThan(4);
    for (const rule of mono) expect(rule).toContain("var(--font-geist-mono, ui-monospace)");
  });
});
