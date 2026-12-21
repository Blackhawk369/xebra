/**
 * One display formatter for dates, relative times, and numbers in the web app.
 *
 * Display only: never parse these strings back into amounts. Exact money math stays in integer
 * base units inside `@xebra/sdk/core`.
 *
 * Defaults preserve the existing English output (`en-GB` dates like "13 Dec" / "13 Dec 2026" and
 * `en-US` numbers like "1,250.50") while letting any caller pass a BCP 47 locale tag (for example
 * `"pt-BR"`) to localize both.
 */

export const DEFAULT_DATE_LOCALE = "en-GB";
export const DEFAULT_NUMBER_LOCALE = "en-US";

const DAY_MS = 86_400_000;

const toDate = (value: Date | number | string): Date =>
  value instanceof Date ? value : new Date(value);

const startOfLocalDay = (ms: number): number => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/** Short local date without year, e.g. "13 Dec" in English. */
export function formatShortDate(
  value: Date | number | string,
  locale: string = DEFAULT_DATE_LOCALE,
): string {
  return toDate(value).toLocaleDateString(locale, { day: "numeric", month: "short" });
}

/** UTC calendar date, e.g. "13 Dec 2026" in English. */
export function formatUtcDate(
  value: Date | number | string,
  locale: string = DEFAULT_DATE_LOCALE,
): string {
  return toDate(value).toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** UTC date and time, e.g. "13 Dec 2026, 21:54" in English. */
export function formatUtcDateTime(
  value: Date | number | string,
  locale: string = DEFAULT_DATE_LOCALE,
): string {
  return toDate(value).toLocaleString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });
}

/**
 * Relative timestamp for recent transfers: "Just now", "3 min ago", "3 h ago", "Yesterday", then
 * the short date. Non-English locales use `Intl.RelativeTimeFormat` and fall back to the localized
 * short date beyond yesterday.
 */
export function formatRelativeTime(
  at: number,
  now: number = Date.now(),
  locale: string = DEFAULT_DATE_LOCALE,
): string {
  const ms = now - at;
  const isEnglish = locale.toLowerCase().startsWith("en");

  if (ms < 60_000) {
    if (isEnglish) return "Just now";
    return new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" }).format(
      0,
      "second",
    );
  }
  if (ms < 3_600_000) {
    const mins = Math.floor(ms / 60_000);
    if (isEnglish) return `${mins} min ago`;
    return new Intl.RelativeTimeFormat(locale, { numeric: "always", style: "short" }).format(
      -mins,
      "minute",
    );
  }
  const days = Math.round((startOfLocalDay(now) - startOfLocalDay(at)) / DAY_MS);
  if (days === 0) {
    const hours = Math.floor(ms / 3_600_000);
    if (isEnglish) return `${hours} h ago`;
    return new Intl.RelativeTimeFormat(locale, { numeric: "always", style: "short" }).format(
      -hours,
      "hour",
    );
  }
  if (days === 1) {
    if (isEnglish) return "Yesterday";
    return new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" }).format(
      -1,
      "day",
    );
  }
  return formatShortDate(at, locale);
}

/** Whole number grouping for counts and totals, e.g. "1,250" in English. */
export function formatInteger(value: number, locale: string = DEFAULT_NUMBER_LOCALE): string {
  return value.toLocaleString(locale);
}

export interface UsdcDisplayOptions {
  minDecimals?: number;
  maxDecimals?: number;
  locale?: string;
}

/**
 * Formats a numeric USDC amount for display only.
 * Never parse the returned string back into money.
 */
export function formatUsdcDisplay(value: number, options: UsdcDisplayOptions = {}): string {
  const { minDecimals = 2, maxDecimals = 2, locale = DEFAULT_NUMBER_LOCALE } = options;
  return value.toLocaleString(locale, {
    minimumFractionDigits: minDecimals,
    maximumFractionDigits: Math.max(minDecimals, maxDecimals),
  });
}
