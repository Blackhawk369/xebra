import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoinLogo } from "./send-ui";

// send-ui.tsx is compiled with the classic JSX runtime under vitest, which looks React up as a
// global.
(globalThis as { React?: unknown }).React = React;

const logo = (coin?: string) => renderToStaticMarkup(createElement(CoinLogo, { coin }));

describe("CoinLogo (#367)", () => {
  it("draws USDC by default", () => {
    expect(logo()).toContain('src="/tokens/usdc.svg"');
  });

  it("draws a coin's own logo from lib/coins.ts, as decoration", () => {
    const html = logo("PYUSD");
    expect(html).toContain('src="/tokens/pyusd.svg"');
    expect(html).toContain('alt=""');
  });

  it.each([
    ["USDT0", "U"],
    ["USDG", "U"],
    ["AUSD", "A"],
    ["usde", "U"],
    ["XYZ", "X"],
  ])("draws %s's initial, never another coin's logo, when it has none", (coin, initial) => {
    const html = logo(coin);
    expect(html).not.toContain("<img");
    expect(html).toBe(`<span class="lg lg-initial" aria-hidden="true">${initial}</span>`);
  });
});
