import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { XebraError } from "../errors.js";
import {
  formatUsdc,
  formatUsdc6,
  formatUsdcAmount,
  parseUsdc,
  parseUsdc6,
  parseUsdcAmount,
} from "./amounts.js";
import { unitsToStroops } from "./fees/stellar.js";

const VALID_DECIMAL_6 = /^\s*(?:\d+(?:\.\d{0,6})?|\.\d{1,6})\s*$/;
const VALID_DECIMAL_7 = /^\s*(?:\d+(?:\.\d{0,7})?|\.\d{1,7})\s*$/;
const VALID_CANONICAL_POSITIVE = /^\s*\d{1,12}(?:\.\d{1,6})?\s*$/;

function isZeroDecimal(s: string): boolean {
  const digits = s.trim().replace(".", "");
  return digits.length > 0 && /^0+$/.test(digits);
}

function catchError(fn: () => unknown): unknown {
  try {
    fn();
    return undefined;
  } catch (err) {
    return err;
  }
}

describe("SDK amount parser properties (#374)", () => {
  it("parseUsdc6(formatUsdc6(units)) round-trips non-negative 6-decimal units", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 18n }), (units) => {
        const display = formatUsdc6(units);
        // formatUsdc6 uses en-US thousands commas for display; strip grouping before re-parsing.
        expect(parseUsdc6(display.replaceAll(",", ""))).toBe(units);
      }),
      { numRuns: 500 },
    );
  });

  it("parseUsdcAmount(formatUsdcAmount(units)) is the identity for positive 6-decimal amounts up to 12 whole digits", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: 999_999_999_999_999_999n }), (units) => {
        const wire = formatUsdcAmount(units);
        expect(parseUsdcAmount(wire)).toBe(units);
      }),
      { numRuns: 500 },
    );
  });

  it("parseUsdc(formatUsdc(stroops)) round-trips non-negative 7-decimal stroops", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 19n }), (stroops) => {
        const display = formatUsdc(stroops);
        expect(parseUsdc(display.replaceAll(",", ""))).toBe(stroops);
      }),
      { numRuns: 500 },
    );
  });

  it("unitsToStroops scales 6-decimal units to 7-decimal stroops by 10 and stroops-to-units never rounds up", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }), (units) => {
        const stroops = unitsToStroops(units);
        expect(stroops).toBe(BigInt(units) * 10n);
        expect(stroops / 10n).toBe(BigInt(units));
      }),
      { numRuns: 500 },
    );

    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 19n }), (stroops) => {
        const truncatedUnits = stroops / 10n;
        // Converting stroops -> 6-decimal units via bigint division truncates and never rounds up.
        expect(truncatedUnits * 10n).toBeLessThanOrEqual(stroops);
        expect(stroops - truncatedUnits * 10n).toBeLessThan(10n);
        expect(stroops - truncatedUnits * 10n).toBeGreaterThanOrEqual(0n);
      }),
      { numRuns: 500 },
    );
  });

  it("parseUsdc6 and parseUsdc throw XebraError(invalid_amount) on arbitrary invalid strings", () => {
    const junk6 = fc
      .oneof(
        fc.string(),
        fc.constantFrom("", " ", ".", "-1", "-0.01", "1e6", "1,000", "1.2.3", "0.1234567", "NaN"),
      )
      .filter((s) => !VALID_DECIMAL_6.test(s));

    fc.assert(
      fc.property(junk6, (bad) => {
        const err = catchError(() => parseUsdc6(bad));
        expect(err).toBeInstanceOf(XebraError);
        expect((err as XebraError).code).toBe("invalid_amount");
      }),
      { numRuns: 500 },
    );

    const junk7 = fc
      .oneof(
        fc.string(),
        fc.constantFrom("", " ", ".", "-1", "-0.01", "1e7", "1,000", "1.2.3", "0.12345678", "NaN"),
      )
      .filter((s) => !VALID_DECIMAL_7.test(s));

    fc.assert(
      fc.property(junk7, (bad) => {
        const err = catchError(() => parseUsdc(bad));
        expect(err).toBeInstanceOf(XebraError);
        expect((err as XebraError).code).toBe("invalid_amount");
      }),
      { numRuns: 500 },
    );
  });

  it("parseUsdcAmount never throws and returns null for zero, >6 decimals, >12 whole digits, or junk", () => {
    const invalidWire = fc
      .oneof(
        fc.string(),
        fc.constantFrom(
          "",
          " ",
          "0",
          "0.0",
          "0.000000",
          "-1",
          ".5",
          "1.",
          "1.1234567",
          "1000000000000",
          "1e3",
          "1,000",
        ),
      )
      .filter((s) => !VALID_CANONICAL_POSITIVE.test(s) || isZeroDecimal(s));

    fc.assert(
      fc.property(invalidWire, (bad) => {
        expect(parseUsdcAmount(bad)).toBeNull();
      }),
      { numRuns: 500 },
    );
  });
});
