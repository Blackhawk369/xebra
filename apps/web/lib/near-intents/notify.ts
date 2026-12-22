import * as oneclick from "./oneclick";

/**
 * Tells 1Click which transaction brought a deposit, once Circle's mint has landed. 1Click watches
 * its deposit addresses anyway; this stops one it missed from sitting there. It moves nothing, so a
 * failure is logged and the transfer carries on.
 */

const RETRY_MS = 60_000;
const REMEMBERED = 1_000;
/** When each deposit may next be sent: never once 1Click has taken it. Per server instance. */
const nextTry = new Map<string, number>();

export async function notifyDeposit(depositAddress: string, txHash: string): Promise<void> {
  const key = `${depositAddress}:${txHash}`;
  if ((nextTry.get(key) ?? 0) > Date.now()) return;
  // Marked before the call, so a status poll that overlaps this one does not send a second.
  nextTry.set(key, Number.POSITIVE_INFINITY);
  if (nextTry.size > REMEMBERED) nextTry.delete(nextTry.keys().next().value as string);
  try {
    await oneclick.submitDeposit(txHash, depositAddress);
    console.info("[xebra] near-intents: told 1Click about the deposit", { depositAddress, txHash });
  } catch (err) {
    nextTry.set(key, Date.now() + RETRY_MS);
    console.warn("[xebra] near-intents: 1Click did not take the deposit notice", {
      depositAddress,
      txHash,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
