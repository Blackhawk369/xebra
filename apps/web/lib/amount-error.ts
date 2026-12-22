/**
 * Plain-word error message when a typed USDC amount cannot be parsed by the SDK's `parseUsdc` /
 * `parseUsdc6`. Keeps the SDK's own developer message unchanged while showing a human sentence.
 */
export function friendlyAmountError(input: string, maxDecimals: 6 | 7): string {
  const trimmed = input.trim();
  const m = /^\d*\.(\d+)$/.exec(trimmed);
  if (m && (m[1]?.length ?? 0) > maxDecimals) {
    return `USDC has at most ${maxDecimals} decimal places.`;
  }
  return "Type the amount in numbers, like 25 or 25.50.";
}
