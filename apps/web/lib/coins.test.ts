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
      expect(coin.logoPath).toMatch(/^\/tokens\/.+\.svg$/);
      expect(coin.summary.trim().length).toBeGreaterThan(10);
      expect(coinDisplay(coin.symbol)).toEqual(coin);
    }
  });
});
