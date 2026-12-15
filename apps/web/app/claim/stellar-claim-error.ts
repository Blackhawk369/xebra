import { type UserError, describeError } from "../../lib/user-error";

const STILL_WAITING = "The transfer is still waiting on Stellar to be finished.";

/**
 * A failed Stellar finish, written the site's way (`lib/user-error.ts`) but for a claim: the
 * person is not sending their own USDC, so "send again" and "your USDC hasn't moved" would mislead.
 * The burned USDC waits for whoever finishes it, which is said instead, except when the mint may
 * already have gone out.
 */
export function stellarFinishError(err: unknown, wallet?: string): UserError {
  const e = describeError(err, { wallet, chain: "Stellar", feeToken: "XLM" });
  if (e.funds === "uncertain") return e;
  if (e.tone === "info") {
    return {
      ...e,
      body: `${e.body} ${STILL_WAITING}`,
      steps: ["Finish it whenever you're ready."],
      funds: null,
    };
  }
  return {
    ...e,
    title:
      e.title === "The transfer didn't go through" ? "Could not finish it on Stellar" : e.title,
    body: `${e.body} ${STILL_WAITING}`,
    steps: e.steps.map((s) => s.replace(/^Send again\.$/, "Try again.")),
    funds: null,
  };
}
