import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COINS, coinDisplay } from "./coins";

describe("COINS display data", () => {
  it("has unique symbols", () => {
    const symbols = COINS.map((c) => c.symbol);
    expect(new Set(symbols).size).toBe(symbols.length);
  });

  it("includes only display fields (no contract addresses, decimals, or chain lists)", () => {
    const allowed = new Set(["symbol", "name", "issuer", "issuerSite", "logoPath", "summary"]);
    for (const coin of COINS) {
      for (const key of Object.keys(coin)) {
        expect(allowed.has(key), `unexpected field ${key} on ${coin.symbol}`).toBe(true);
      }
      expect(coin.issuerSite).toMatch(/^https:\/\//);
      expect(coin.summary.trim().length).toBeGreaterThan(10);
      expect(coinDisplay(coin.symbol)).toEqual(coin);
    }
  });

  // #367: a logoPath that points at nothing drew a broken image. Only an issuer's own file is listed.
  it("names only logo files that are in public/tokens", () => {
    for (const coin of COINS) {
      if (coin.logoPath === undefined) continue;
      expect(coin.logoPath, coin.symbol).toMatch(/^\/tokens\/.+\.svg$/);
      const file = new URL(`../public${coin.logoPath}`, import.meta.url);
      expect(existsSync(file), `${coin.symbol}: ${coin.logoPath}`).toBe(true);
    }
  });

  it("has a logo for USDC and PYUSD, and lists USDG and AUSD", () => {
    expect(coinDisplay("USDC")?.logoPath).toBe("/tokens/usdc.svg");
    expect(coinDisplay("PYUSD")?.logoPath).toBe("/tokens/pyusd.svg");
    expect(coinDisplay("USDG")?.issuerSite).toBe("https://globaldollar.com");
    expect(coinDisplay("AUSD")?.issuerSite).toBe("https://www.agora.finance");
  });
});
