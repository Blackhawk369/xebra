import { StrKey } from "@stellar/stellar-sdk";
import type { AddressCheck } from "./solana.js";

/**
 * The one sentence for a recipient that cannot receive a transfer into Stellar. The xebra.exchange
 * API and forms say the same words, so a person sees one wording wherever they paste the address.
 */
export const STELLAR_RECIPIENT_FORMAT =
  "The recipient must be a Stellar account address starting with G, or an exchange deposit address starting with M.";

/**
 * A recipient for a transfer into Stellar, from any chain: a `G...` account, or a muxed `M...`
 * address (a `G...` account plus a numeric id, the deposit address an exchange hands out). Circle's
 * CctpForwarder pays either; the hook carries the text whole, so there are no bytes to return.
 *
 * Refused: a `C...` contract, which has no trustline to check before the burn, so a mint the
 * forwarder cannot pay would leave the USDC waiting; and anything that is not a Stellar address.
 * Whether the account exists and holds a USDC trustline is a network question this does not ask.
 */
export function checkStellarRecipient(input: string): AddressCheck {
  const value = input.trim();
  if (value === "") return { ok: false };
  if (StrKey.isValidEd25519PublicKey(value) || StrKey.isValidMed25519PublicKey(value)) {
    return { ok: true };
  }
  return { ok: false, error: STELLAR_RECIPIENT_FORMAT };
}
