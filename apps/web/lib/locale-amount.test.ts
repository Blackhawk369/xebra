import { describe, expect, it } from "vitest";
import { formatInLocale, normalizeLocaleAmount, usesDecimalComma } from "./locale-amount";

describe("normalizeLocaleAmount", () => {
  it.each([
    ["es", "12,50", "12.50", "12,50"],
    ["pt-BR", "0,25", "0.25", "0,25"],
    ["fr", "100,5", "100.5", "100,5"],
    ["ru", "7,1234", "7.1234", "7,1234"],
    ["en", "12.50", "12.50", "12.50"],
  ])("normalises %s input %s -> %s (shown as %s)", (locale, input, canonical, formatted) => {
    const res = normalizeLocaleAmount(input, locale);
    expect(res).toEqual({ ok: true, canonical, formatted });
  });

  it("refuses decimal commas in dot-decimal locales", () => {
    expect(usesDecimalComma("en")).toBe(false);
    const res = normalizeLocaleAmount("12,50", "en");
    expect(res.ok).toBe(false);
  });

  it("refuses ambiguous inputs with both marks or comma followed by exactly 3 digits", () => {
    const both = normalizeLocaleAmount("1.234,56", "es");
    expect(both.ok).toBe(false);
    if (!both.ok) expect(both.error).toContain("?");

    const threeDigits = normalizeLocaleAmount("1,000", "pt-BR");
    expect(threeDigits.ok).toBe(false);
    if (!threeDigits.ok) expect(threeDigits.error).toContain("Did you mean");
  });

  it("refuses a dot before exactly three digits where the comma is the decimal mark", () => {
    expect(normalizeLocaleAmount("1.000", "es").ok).toBe(false);
    expect(normalizeLocaleAmount("1.000", "en").ok).toBe(true);
    expect(normalizeLocaleAmount("12.50", "es").ok).toBe(true);
  });

  it("formats canonical amounts back in the locale's decimal mark", () => {
    expect(formatInLocale("12.50", "es")).toBe("12,50");
    expect(formatInLocale("12.50", "en")).toBe("12.50");
  });
});
