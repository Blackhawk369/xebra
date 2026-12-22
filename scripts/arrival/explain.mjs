// Turns a failed `arrive` simulation into words for the person who ran it.
//
// A deposit is not caught, so an adapter's or vault's own error code comes through as it is, and its
// number can be one of the arrival contract's (DeFindex's `MinShares` is #1, this contract's
// `BadMessage` too). The one-line error does not say who raised it; the diagnostic events do.

const DEPOSIT_FAILED =
  "The deposit failed, so nothing was minted and the message is still unused. Try again later, or the beneficiary can run this with --plain and their own --source. A deposit that asked for more shares than the vault now gives fails every time: only --plain completes it.";

/**
 * @param {string} error The simulation's error text.
 * @param {string[]} calls Function names of the calls that failed, from the diagnostic events.
 * @param {Record<number, string>} errors The arrival contract's own error codes.
 */
export function explain(error, calls, errors) {
  const first = error.split("\n")[0];
  if (calls.includes("deposit")) return `${DEPOSIT_FAILED} ${first}`;
  const code = error.match(/Error\(Contract, #(\d+)\)/)?.[1];
  return (errors[code] ? `${errors[code]} ` : "") + first;
}
