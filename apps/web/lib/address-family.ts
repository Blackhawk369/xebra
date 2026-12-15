import { familyOfChain } from "./beneficiaries";
import { STELLAR_USDC } from "./stellar-can-hold";

/**
 * What a pasted address plainly is, from its shape alone, and what to say when it does not fit the
 * chain the money is going to (reports/standout/mockups/f.html, `looksLike` and `addrState`).
 *
 * Shape only: whether the address is real (a checksum, a key on the curve, an account that can hold
 * USDC) is each form's own check. This only spots the common mistake of an address from another
 * chain, and points at the chain it belongs to, among the ones this source really sends to.
 */

/** `hex64` is a Sui or an Aptos address: the two share one format, so it is never guessed. */
export type AddressKind = "stellar" | "evm" | "solana" | "hex64";

const STELLAR = /^(G[A-Z2-7]{55}|M[A-Z2-7]{68})$/;
const EVM = /^0x[0-9a-fA-F]{40}$/;
const HEX64 = /^0x[0-9a-fA-F]{64}$/;
const SOLANA = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function addressKind(raw: string): AddressKind | null {
  const a = raw.trim();
  // Stellar first: its letters are all base58 too.
  if (STELLAR.test(a)) return "stellar";
  if (EVM.test(a)) return "evm";
  if (HEX64.test(a)) return "hex64";
  if (SOLANA.test(a) && !/^[GM][A-Z2-7]+$/.test(a)) return "solana";
  return null;
}

/** Whether an address of this kind is one `chain` takes. */
function fits(kind: AddressKind, chain: string): boolean {
  const family = familyOfChain(chain);
  if (kind === "hex64") return family === "sui" || family === "aptos";
  return family === kind;
}

export interface Mismatch {
  text: string;
  /** Chains on offer from this source that the address could belong to. */
  choices: string[];
  /** True when the address fits several chains (EVM, or Sui and Aptos): never switched for them. */
  group: boolean;
}

/**
 * Why `address` does not belong on `to`, or null when it does, or when it is not a whole address
 * of any kind yet (the form's own format message covers that). `options` are the chains this
 * source sends to.
 */
export function receiverMismatch(
  address: string,
  to: string,
  from: string,
  options: readonly string[],
  nameOf: (chain: string) => string,
): Mismatch | null {
  const kind = addressKind(address);
  if (!kind || fits(kind, to)) return null;
  const choices = options.filter((c) => c !== to && fits(kind, c));
  if (kind === "evm") {
    return {
      text: "This looks like an address for Base, Arbitrum or a chain like them.",
      choices,
      group: true,
    };
  }
  if (kind === "hex64") {
    return { text: "This looks like a Sui or Aptos address.", choices, group: true };
  }
  const chain = kind;
  const named = nameOf(chain);
  if (chain === from) {
    return {
      text: `This looks like a ${named} address, and you are sending from ${named}. Paste their ${nameOf(to)} address.`,
      choices: [],
      group: false,
    };
  }
  if (!choices.includes(chain)) {
    return {
      text: `This looks like a ${named} address. ${nameOf(from)} does not send to ${named} here yet.`,
      choices: [],
      group: false,
    };
  }
  return { text: `This looks like a ${named} address.`, choices: [chain], group: false };
}

/**
 * The address a "Switch to …" or "Pick the chain" tap carries across the change of chain. A form
 * clears its address field when its destination changes; a change asked for by the address itself
 * keeps it, but only onto one of the chains it was carried for. Read once.
 */
let carried: { address: string; to: readonly string[] } | null = null;
/** Circle's USDC issuer on Stellar, on either network. */
const USDC_ISSUERS = new Set<string>([STELLAR_USDC.mainnet.issuer, STELLAR_USDC.testnet.issuer]);

/**
 * An address that is well formed but never someone's wallet, said in words (f.html `refusal`):
 * a Stellar secret key anywhere, a Stellar contract, or the account that issues USDC. Null for
 * anything else; the form's own check still decides whether it can be used.
 */
export function receiverRefusal(raw: string, to: string): string | null {
  const a = raw.trim();
  if (/^S[A-Z2-7]{55}$/.test(a)) {
    return "That is a secret key, not an address. Never share it. Ask for the address starting with G or M.";
  }
  if (to !== "stellar") return null;
  if (/^C[A-Z2-7]{55}$/.test(a)) {
    return "That is a contract address (starts with C), not someone's wallet. Ask them for the address starting with G or M.";
  }
  if (USDC_ISSUERS.has(a)) return "That address issues USDC. It is not someone's wallet.";
  return null;
}

export function carryAddress(address: string, to: readonly string[]): void {
  carried = { address, to };
}
/** The carried address when the new destination is one it was carried for, else "". */
export function takeCarriedAddress(to: string): string {
  const c = carried;
  carried = null;
  return c?.to.includes(to) ? c.address : "";
}

const EMPTY = "That is the empty address. Money sent there is gone for good.";

/**
 * A checker's message, said for people: what is wrong and what to do. The SDK's checks speak in
 * bytes, base58 and hex; this keeps their verdict and changes only the words. Safety refusals
 * (burn, system and token addresses) are already plain and pass through.
 */
export function friendlyAddressError(raw: string, chainName: string): string {
  if (/checksum/i.test(raw))
    return "This address has a typo somewhere. Copy it again from their wallet.";
  if (/all-zero address|zero address; nobody/i.test(raw)) return EMPTY;
  if (
    /base58|decodes to|characters|is not a valid|not a .*account \(G|invalid|must be/i.test(raw)
  ) {
    return `This isn't a complete ${chainName} address. Copy it again from their wallet, all of it.`;
  }
  return raw;
}
