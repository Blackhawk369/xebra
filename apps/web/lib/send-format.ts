/**
 * Small formatting rules the send screen shares across every source form, kept pure so they are
 * tested once.
 */

/** A money figure as the mockup shows it: two decimals at full size, any further digits small. */
export function splitFigure(value: string): { whole: string; head: string; tail: string } | null {
  if (!/^\d+(\.\d+)?$/.test(value)) return null;
  const [whole = "", frac = ""] = value.split(".");
  return {
    whole,
    head: frac.slice(0, 2).padEnd(2, "0"),
    tail: frac.slice(2).replace(/0+$/, ""),
  };
}

/** An address split into groups of four, so a person can read it back aloud. */
export function addressGroups(value: string): string[] {
  return value.replace(/\s+/g, "").match(/.{1,4}/g) ?? [];
}

/** The newest `n` rows by time, without changing the list given. */
export function latestTransfers<T extends { at: string }>(rows: readonly T[], n: number): T[] {
  return [...rows].sort((a, b) => b.at.localeCompare(a.at)).slice(0, n);
}

/** The send screen's "They get about": two decimals, cut (not rounded up), so it never overstates. */
export function shortFigure(value: string): string {
  const parts = splitFigure(value);
  return parts ? `${parts.whole}.${parts.head}` : value;
}
