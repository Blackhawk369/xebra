/**
 * Web-layer decimal comma normalisation for locales whose decimal mark is a comma (es, pt-BR, fr,
 * ru, de, etc.). The SDK parsers (`packages/sdk/src/core/amounts.ts`) stay dot-only and unchanged.
 *
 * Ambiguous inputs (both dot and comma, or a comma followed by exactly three digits like "1,000")
 * are refused with a plain question rather than guessed.
 */

const COMMA_DECIMAL_LANGS = new Set(["es", "pt", "fr", "ru", "de", "it", "nl", "pl", "tr", "vi"]);

export function usesDecimalComma(locale: string): boolean {
  const base = locale.trim().toLowerCase().split(/[-_]/)[0] ?? "";
  return COMMA_DECIMAL_LANGS.has(base);
}

export type NormalizedAmount =
  | { ok: true; canonical: string; formatted: string }
  | { ok: false; error: string };

/** Formats a canonical dot-decimal string back into the locale's decimal mark for display. */
export function formatInLocale(canonical: string, locale: string): string {
  return usesDecimalComma(locale) ? canonical.replace(".", ",") : canonical;
}

/**
 * Normalises a user-typed amount string in the web layer before passing it to the SDK's dot-only
 * `parseUsdc` / `parseUsdc6`.
 */
export function normalizeLocaleAmount(raw: string, locale: string): NormalizedAmount {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, canonical: "", formatted: "" };

  const hasDot = trimmed.includes(".");
  const hasComma = trimmed.includes(",");

  if (hasDot && hasComma) {
    return {
      ok: false,
      error:
        "Did you mean thousands or decimals? Use only one decimal mark and no thousands separator.",
    };
  }

  if (hasComma) {
    if (!usesDecimalComma(locale)) {
      return {
        ok: false,
        error: "Use a dot for decimals (for example 12.50) and no commas.",
      };
    }
    const parts = trimmed.split(",");
    if (parts.length > 2) {
      return {
        ok: false,
        error: "Use only one comma for decimals and no thousands separator.",
      };
    }
    const [whole = "", frac = ""] = parts;
    // A comma followed by exactly 3 digits (e.g. "1,000") is ambiguous between thousands and decimals.
    if (whole.length > 0 && /^\d{3}$/.test(frac)) {
      return {
        ok: false,
        error: `Did you mean ${whole}${frac} or ${whole},${frac}? Remove the comma for thousands, or add a digit if you meant decimals.`,
      };
    }
    const canonical = `${whole}.${frac}`;
    return { ok: true, canonical, formatted: formatInLocale(canonical, locale) };
  }

  // In these locales a dot before exactly three digits ("1.000") usually separates thousands.
  if (usesDecimalComma(locale) && /^\d+\.\d{3}$/.test(trimmed)) {
    const [whole = "", frac = ""] = trimmed.split(".");
    return {
      ok: false,
      error: `Did you mean ${whole}${frac} or ${whole},${frac}? Remove the dot for thousands, or add a digit if you meant decimals.`,
    };
  }

  return { ok: true, canonical: trimmed, formatted: formatInLocale(trimmed, locale) };
}
