import { Account, MuxedAccount, StrKey } from "@stellar/stellar-sdk";
import { readStellarRecipient } from "./stellar-recipient";

/**
 * The memo an exchange asks for, on a transfer into Stellar.
 *
 * Every route into Stellar ends in Circle's CctpForwarder, a contract call. A contract call must
 * carry no transaction memo (CAP-67), so a memo typed next to a G... address would be dropped.
 * What does reach the exchange is a muxed M... address: the same G... account plus a 64-bit id.
 * Circle's forwarder pays G, C or M recipients, and since Protocol 23 the USDC contract's
 * `transfer` keeps the id (`to_muxed_id` in the event, `destination_muxed_id` on Horizon), which
 * is how an exchange credits a deposit that came from a contract.
 *
 * So a numeric memo ID becomes the M... address for that account, which the forms already send
 * to; a text or hash memo has nowhere to go and is refused, never accepted and dropped.
 */

/** The largest memo ID Stellar has (an unsigned 64-bit number). */
const MAX_ID = 18446744073709551615n;

export const MEMO_TEXT_REFUSED =
  "This exchange needs a text memo. Xebra can't add text memos yet, so use an exchange deposit address that starts with M, or send to your own wallet first.";

export type MemoResult = { ok: true; address: string } | { ok: false; error: string };

/**
 * `address` with `memo` carried in it, or why it cannot be; null when there is no memo. `carries`
 * is false on a route whose recipient cannot be an M... address.
 */
export function applyMemo(
  address: string,
  memo: string,
  opts: { carries?: boolean } = {},
): MemoResult | null {
  const m = memo.trim();
  if (m === "") return null;
  if (opts.carries === false) {
    return {
      ok: false,
      error:
        "This route can't carry a memo. Send to your own Stellar wallet first, then on to the exchange.",
    };
  }
  const a = address.trim();
  if (readStellarRecipient(a)?.muxed) {
    return {
      ok: false,
      error:
        "This address starts with M, so it already carries the exchange's memo. Leave the memo empty.",
    };
  }
  if (!StrKey.isValidEd25519PublicKey(a)) {
    return { ok: false, error: "Paste the exchange's Stellar address first, then the memo." };
  }
  if (!/^\d+$/.test(m)) return { ok: false, error: MEMO_TEXT_REFUSED };
  const id = BigInt(m);
  if (id > MAX_ID) {
    return {
      ok: false,
      error: "That memo is longer than a memo ID can be. Check it against the exchange.",
    };
  }
  return { ok: true, address: new MuxedAccount(new Account(a, "0"), id.toString()).accountId() };
}

/** The memo ID an M... address carries, for the review's "Memo" line; null for anything else. */
export function memoOf(address: string): string | null {
  const r = readStellarRecipient(address);
  return r?.muxed ? r.id : null;
}

/**
 * Whether a memo box is left showing a memo that will not be sent: the field holds the plain
 * account (`base`), and `memo` is one that would have turned it into an M... address. It happens
 * when the field is filled from outside the box, by a pasted address or payment link.
 */
export function memoLeftBehind(address: string, base: string | null, memo: string): boolean {
  return base !== null && address === base && applyMemo(base, memo)?.ok === true;
}
