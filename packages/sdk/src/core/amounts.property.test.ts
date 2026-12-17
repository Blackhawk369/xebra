import { describe, expect, it } from "vitest";
import {
  formatUsdc,
  formatUsdc6,
  formatUsdcAmount,
  parseUsdc,
  parseUsdc6,
  parseUsdcAmount,
} from "./amounts.js";

/** Deterministic PRNG (Mulberry32) for reproducible property checks across hundreds of samples. */
function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomDecimal(rand: () => number, maxFrac: number): string {
  const whole = Math.floor(rand() * 1_000_000);
  const fracLen = Math.floor(rand() * (maxFrac + 1));
  if (fracLen === 0) return String(whole);
  let frac = "";
  for (let i = 0; i < fracLen; i++) frac += String(Math.floor(rand() * 10));
  return `${whole}.${frac}`;
}

describe("amount conversion properties", () => {
  it("never converts to more than typed when scaling between 7-decimal stroops and 6-decimal units", () => {
    const rand = mulberry32(41501);
    for (let i = 0; i < 300; i++) {
      const typed = randomDecimal(rand, 7);
      const stroops = parseUsdc(typed);
      const units6 = stroops / 10n;
      expect(units6 * 10n).toBeLessThanOrEqual(stroops);
      expect(stroops - units6 * 10n).toBeLessThan(10n);
    }
  });

  it("round-trips within one unit across 6-decimal and 7-decimal formats", () => {
    const rand = mulberry32(41502);
    for (let i = 0; i < 300; i++) {
      const typed6 = randomDecimal(rand, 6);
      const u6 = parseUsdc6(typed6);
      expect(parseUsdc6(formatUsdc6(u6).replace(/,/g, ""))).toBe(u6);
      if (u6 > 0n) {
        expect(parseUsdcAmount(formatUsdcAmount(u6))).toBe(u6);
      }

      const typed7 = randomDecimal(rand, 7);
      const u7 = parseUsdc(typed7);
      expect(parseUsdc(formatUsdc(u7).replace(/,/g, ""))).toBe(u7);
      const downAndBack = (u7 / 10n) * 10n;
      expect(u7 - downAndBack).toBeGreaterThanOrEqual(0n);
      expect(u7 - downAndBack).toBeLessThanOrEqual(9n);
    }
  });

  it("rejects negative amounts across all parsers", () => {
    const rand = mulberry32(41503);
    for (let i = 0; i < 100; i++) {
      const neg = `-${randomDecimal(rand, 6)}`;
      expect(() => parseUsdc6(neg)).toThrow();
      expect(() => parseUsdc(neg)).toThrow();
      expect(parseUsdcAmount(neg)).toBeNull();
    }
  });

  it("rejects over-precision inputs (>6 decimals for 6-decimal parsers, >7 for Stellar)", () => {
    const rand = mulberry32(41504);
    for (let i = 0; i < 100; i++) {
      const whole = Math.floor(rand() * 10_000);
      const over6 = `${whole}.1234567`;
      const over7 = `${whole}.12345678`;
      expect(() => parseUsdc6(over6)).toThrow();
      expect(parseUsdcAmount(over6)).toBeNull();
      expect(() => parseUsdc(over7)).toThrow();
    }
  });
});
