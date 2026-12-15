/**
 * What a transfer into Stellar may promise when the receiver is to get something other than USDC
 * (XLM first), and what happens if the swap on arrival cannot fill.
 *
 * # The problem
 *
 * USDC arrives on Stellar through Circle. Giving the receiver XLM means swapping that USDC on
 * arrival. A swap can fail to fill (thin pool, price moved). The source-chain burn has already
 * happened by then, and Circle has no refunds. Xebra is always non-custodial, so "hold it and
 * retry later" is not allowed: no contract or server of ours may keep the money, even briefly.
 *
 * # The rule
 *
 * 1. A swapped token is only offered when the receiver can ALSO take USDC (a USDC trustline).
 *    Then a swap that cannot reach its minimum delivers plain USDC instead, in the same arrival.
 * 2. Every swap carries a minimum out (`minOut`), set from the quote and the slippage the sender
 *    saw. Below it, the swap does not run at all.
 * 3. If, despite (1), the receiver has lost the USDC trustline by arrival time and the swap cannot
 *    fill, the arrival reverts. The Circle message stays unminted and anyone can submit it again
 *    later (it is public once Circle signs it). The money is on no one's balance sheet in between:
 *    not ours, not a contract's.
 * 4. Until a swap leg actually exists on chain, nothing but USDC is offered (`swapLive: false`).
 *
 * The arrival contract that runs (2) and (3) is the hackathon's "arrive and act" build; it is not
 * deployed. This module is the policy the UI and that contract share.
 */

export type OfferReason = "no-swap" | "no-fallback" | "cannot-hold";

export type Offer =
  | { offer: true; fallback: "USDC" | null }
  | { offer: false; reason: OfferReason };

/** Whether the They-get list may show `token` for this receiver. Tokens it may not show are hidden. */
export function offerOnStellar(
  token: string,
  ctx: { holds: Readonly<Record<string, boolean>>; swapLive: boolean },
): Offer {
  if (token === "USDC") {
    return ctx.holds.USDC
      ? { offer: true, fallback: null }
      : { offer: false, reason: "cannot-hold" };
  }
  if (!ctx.swapLive) return { offer: false, reason: "no-swap" };
  if (!ctx.holds.USDC) return { offer: false, reason: "no-fallback" };
  if (token !== "XLM" && !ctx.holds[token]) return { offer: false, reason: "cannot-hold" };
  return { offer: true, fallback: "USDC" };
}

/** The least the swap may pay out: the quote less `slippageBps`, rounded down. */
export function minOut(quoted: bigint, slippageBps: number): bigint {
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps >= 10_000) {
    throw new Error(`slippage must be 0 to 9999 basis points, got ${slippageBps}`);
  }
  return (quoted * BigInt(10_000 - slippageBps)) / 10_000n;
}

export type Arrival = "deliver-swapped" | "deliver-usdc" | "revert-retry";

/**
 * What the arrival does. `swapOut` is what the swap would pay now, or null when it cannot fill.
 * Never "hold": a revert leaves the message unminted, where anyone can finish it later.
 */
export function settleArrival(a: {
  swapOut: bigint | null;
  minOut: bigint;
  holdsUsdc: boolean;
}): Arrival {
  if (a.swapOut !== null && a.swapOut >= a.minOut) return "deliver-swapped";
  return a.holdsUsdc ? "deliver-usdc" : "revert-retry";
}
