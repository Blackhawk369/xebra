import { describe, expect, it } from "vitest";
import {
  formatInteger,
  formatRelativeTime,
  formatShortDate,
  formatUsdcDisplay,
  formatUtcDate,
  formatUtcDateTime,
} from "./format-locale";

describe("format-locale (default English output)", () => {
  it("matches existing English date formats", () => {
    const ts = Date.UTC(2026, 11, 13, 21, 54, 54);
    expect(formatShortDate(ts)).toBe("13 Dec");
    expect(formatUtcDate("2026-12-13T21:54:54.000Z")).toBe("13 Dec 2026");
    expect(formatUtcDateTime("2026-12-13T21:54:54.000Z")).toBe("13 Dec 2026, 21:54");
  });

  it("matches existing English relative times", () => {
    const now = Date.UTC(2026, 11, 14, 12, 0);
    expect(formatRelativeTime(now - 20_000, now)).toBe("Just now");
    expect(formatRelativeTime(now - 3 * 60_000, now)).toBe("3 min ago");
    expect(formatRelativeTime(now - 3 * 3_600_000, now)).toBe("3 h ago");
    expect(formatRelativeTime(now - 30 * 3_600_000, now)).toBe("Yesterday");
    expect(formatRelativeTime(Date.UTC(2026, 11, 8, 12, 0), now)).toBe("8 Dec");
  });

  it("matches existing English integer and USDC display formats", () => {
    expect(formatInteger(2500)).toBe("2,500");
    expect(formatUsdcDisplay(24)).toBe("24.00");
    expect(formatUsdcDisplay(1250.5)).toBe("1,250.50");
    expect(formatUsdcDisplay(0.087857, { minDecimals: 2, maxDecimals: 6 })).toBe("0.087857");
    expect(formatUsdcDisplay(0.0024, { minDecimals: 2, maxDecimals: 4 })).toBe("0.0024");
  });
});

describe("format-locale (non-English locales)", () => {
  it("formats dates, relative times, and numbers using the requested locale", () => {
    const iso = "2026-12-13T21:54:54.000Z";
    const expectedDate = new Date(iso).toLocaleDateString("pt-BR", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
    expect(formatUtcDate(iso, "pt-BR")).toBe(expectedDate);

    const expectedUsdc = (1250.5).toLocaleString("pt-BR", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    expect(formatUsdcDisplay(1250.5, { locale: "pt-BR" })).toBe(expectedUsdc);

    const expectedInt = (2500).toLocaleString("pt-BR");
    expect(formatInteger(2500, "pt-BR")).toBe(expectedInt);

    const now = Date.UTC(2026, 11, 14, 12, 0);
    const ptYesterday = formatRelativeTime(now - 30 * 3_600_000, now, "pt-BR");
    expect(ptYesterday).not.toBe("Yesterday");
    expect(ptYesterday.length).toBeGreaterThan(0);
  });
});
