import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { OFT_SHARED_DECIMALS, convertOftUnits, parseOftAmount } from "./index.js";

/**
 * Coins carry different decimals on different chains (Stellar assets 7, most EVM stablecoins 6,
 * USDe 18) and only 6 cross between them. A conversion that rounds up would send more than the
 * person typed, so these hold for every amount, not a hand-picked list.
 */
const decimals = fc.constantFrom(6, 7, 18);
const units = fc.bigInt({ min: 0n, max: 10n ** 30n });
const dust = (d: number) => 10n ** BigInt(d - OFT_SHARED_DECIMALS);

/** Whole part and up to `places` decimals, as someone would type it. */
const typed = (places: number) =>
  fc
    .tuple(
      fc.bigInt({ min: 0n, max: 10n ** 12n }),
      fc.array(fc.integer({ min: 0, max: 9 }), { maxLength: places }),
    )
    .map(([whole, frac]) => (frac.length ? `${whole}.${frac.join("")}` : String(whole)))
    // Zero is refused on its own terms, so these are amounts that could be sent.
    .filter((text) => /[1-9]/.test(text));

describe("converting between a coin's decimals", () => {
  it("never gives more than was there", () => {
    fc.assert(
      fc.property(units, decimals, decimals, (n, from, to) => {
        // Compared in the shared 6 decimals both ends carry.
        const there = convertOftUnits(n, from, to) / dust(to);
        expect(there <= n / dust(from)).toBe(true);
      }),
    );
  });

  it("comes back within one shared unit", () => {
    fc.assert(
      fc.property(units, decimals, decimals, (n, from, to) => {
        const back = convertOftUnits(convertOftUnits(n, from, to), to, from);
        expect(back <= n).toBe(true);
        expect(n - back < dust(from)).toBe(true);
      }),
    );
  });

  it("is never negative, and refuses a negative amount", () => {
    fc.assert(
      fc.property(units, decimals, decimals, (n, from, to) => {
        expect(convertOftUnits(n, from, to) >= 0n).toBe(true);
      }),
    );
    expect(() => convertOftUnits(-1n, 7, 6)).toThrow();
  });
});

describe("reading what was typed", () => {
  it("is exact for up to 6 decimals, in any chain's units", () => {
    fc.assert(
      fc.property(typed(6), decimals, (text, d) => {
        const n = parseOftAmount(text, d);
        expect(n % dust(d)).toBe(0n);
        // Reading it back as 7-decimal units must say the same number.
        const [whole = "0", frac = ""] = text.split(".");
        expect(n).toBe(BigInt(whole) * 10n ** BigInt(d) + BigInt(frac.padEnd(d, "0")));
      }),
    );
  });

  it("refuses more than 6 decimals, however it is padded", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 9n }),
        fc.integer({ min: 1, max: 9 }),
        fc.integer({ min: 0, max: 8 }),
        decimals,
        (whole, last, extra, d) => {
          const text = `${whole}.${"0".repeat(6)}${"0".repeat(extra)}${last}`;
          expect(() => parseOftAmount(text, d)).toThrow();
        },
      ),
    );
  });

  it("refuses a negative number, whatever follows the sign", () => {
    fc.assert(
      fc.property(typed(6), decimals, (text, d) => {
        expect(() => parseOftAmount(`-${text}`, d)).toThrow();
      }),
    );
  });
});
