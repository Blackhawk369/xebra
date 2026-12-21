/** Rules about a 1Click deposit that the page needs. No server code here: this ships to browsers. */

/** How long after the mint 1Click may still say it is waiting before the page says something. */
export const UNNOTICED_AFTER_MS = 10 * 60_000;

/**
 * Whether a quote's deadline has passed, so its deposit address must not be burned into. A quote
 * with no readable deadline is not treated as expired.
 */
export function quoteExpired(deadline: string | undefined, now = Date.now()): boolean {
  const at = deadline ? Date.parse(deadline) : Number.NaN;
  return Number.isFinite(at) && now >= at;
}

/** Whether the mint landed a while ago and 1Click still has not seen the deposit. */
export function depositUnnoticed(
  status: string | undefined,
  mintSeenAt: number | null,
  now = Date.now(),
): boolean {
  return (
    status === "PENDING_DEPOSIT" && mintSeenAt !== null && now - mintSeenAt >= UNNOTICED_AFTER_MS
  );
}
