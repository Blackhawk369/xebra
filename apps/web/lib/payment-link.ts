import { checkAddressOn, evmChainForChainId } from "@xebra/sdk/core";
import { USDC_MINT_MAINNET } from "./solana-recipient";
import { STELLAR_USDC } from "./stellar-can-hold";
import { MEMO_TEXT_REFUSED, applyMemo } from "./stellar-memo";
import { readStellarRecipient } from "./stellar-recipient";

/**
 * A pasted payment link, read for the one thing a send form needs from it: who gets the money.
 *
 * Wallets and exchanges share addresses as links: SEP-7 (`web+stellar:pay?destination=...`),
 * EIP-681 (`ethereum:...`) and Solana Pay (`solana:...`). The link is somebody else's text, so it
 * is read strictly. Anything this does not understand is refused, never guessed at, and the
 * recipient it hands back is only ever a plain address that goes through the form's own checks
 * like one typed in. The amount and the chain in a link are suggestions: they come back as
 * sentences for the person to read (`notes`) and are never put in a field.
 */

export interface PaymentLinkOk {
  ok: true;
  scheme: "stellar" | "evm" | "solana";
  /** What goes in the address field: the address as the link names it, or the M... for a memo. */
  address: string;
  /** For a SEP-7 link with a memo ID: the G... account and the id, as the memo box takes them. */
  memo?: { base: string; id: string };
  /** What the link asked for that was not applied, said for people. */
  notes: string[];
}
export type PaymentLink = PaymentLinkOk | { ok: false; error: string };

const SCHEME = /^(web\+stellar|ethereum|solana):([\s\S]*)$/i;
/** Control characters, zero-width characters and the ones that reorder text. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: finding them is the point
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;
const MAX_LENGTH = 2000;

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const NOT_A_LINK = "That is not a payment link we can read.";
const HIDDEN_LINK =
  "This link has hidden characters in it, so it is not safe to read. Ask for it again.";
const TWICE = "This link asks for the same thing twice. Ask for a new one.";
const ESCAPED =
  "This link has &amp; where it should have &, so part of it would be lost. Ask for it again.";
const CUT = "This link has a # in it, so part of it would be lost. Ask for a new one.";

/** Whether the text starts like a payment link (so the form should read it as one). */
export function looksLikePaymentLink(input: string): boolean {
  return SCHEME.test(input.trim());
}

const refuse = (error: string): PaymentLink => ({ ok: false, error });

/** The one value of `key`: null when absent, undefined when it appears more than once. */
function only(params: URLSearchParams, key: string): string | null | undefined {
  const all = params.getAll(key);
  if (all.length > 1) return undefined;
  return all[0] ?? null;
}

/** A value from the link as it is shown back: short, so a long one cannot fill the screen. */
function shown(value: string, max = 40): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

export function readPaymentLink(input: string): PaymentLink {
  const text = input.trim();
  if (text.length > MAX_LENGTH) return refuse(NOT_A_LINK);
  const m = SCHEME.exec(text);
  if (!m) return refuse(NOT_A_LINK);
  if (HIDDEN.test(text)) {
    return refuse(HIDDEN_LINK);
  }
  // The same characters hidden behind a percent escape are no safer.
  try {
    if (HIDDEN.test(decodeURIComponent(text))) return refuse(HIDDEN_LINK);
  } catch {
    // A broken escape is left to the readers below, which refuse what they cannot read.
  }
  // Copied out of a web page's code, every `&` reads `&amp;` and the names after it are not known.
  if (/&amp;/i.test(text)) return refuse(ESCAPED);
  // The scheme is case-insensitive (RFC 3986). Nothing after it is: base58 and hex bodies keep
  // their case, so a typo is not hidden by lower-casing.
  const scheme = (m[1] ?? "").toLowerCase();
  // A `#` ends a link's query. In a Stellar link whatever follows can be the memo, or the rest of
  // it, so it is refused rather than cut off.
  if (scheme === "web+stellar" && (m[2] ?? "").includes("#")) return refuse(CUT);
  const rest = (m[2] ?? "").replace(/#[\s\S]*$/, "");
  const q = rest.indexOf("?");
  const head = q === -1 ? rest : rest.slice(0, q);
  const params = new URLSearchParams(q === -1 ? "" : rest.slice(q + 1));
  if (scheme === "web+stellar") return readSep7(head, params);
  if (scheme === "ethereum") return readEip681(head, params);
  return readSolanaPay(head, params);
}

// ---------------------------------------------------------------------------
// SEP-7 (Stellar)
// ---------------------------------------------------------------------------

function readSep7(op: string, params: URLSearchParams): PaymentLink {
  // `tx` and the other operations carry no destination: they are not a payment to someone.
  if (op.toLowerCase() !== "pay") return refuse(NOT_A_LINK);
  const destination = only(params, "destination");
  if (destination === undefined) return refuse("This link names more than one recipient.");
  if (!destination) return refuse("This link has no recipient.");
  const to = readStellarRecipient(destination);
  if (!to) {
    return refuse(
      "The recipient in this link is not a Stellar account address (G...) or an exchange deposit address (M...).",
    );
  }

  const amount = only(params, "amount");
  const code = only(params, "asset_code");
  const issuer = only(params, "asset_issuer");
  const memo = only(params, "memo");
  const memoType = only(params, "memo_type");
  if ([amount, code, issuer, memo, memoType].includes(undefined)) return refuse(TWICE);

  const notes: string[] = [];
  const isUsdc =
    code === "USDC" &&
    (issuer === STELLAR_USDC.mainnet.issuer || issuer === STELLAR_USDC.testnet.issuer);
  const asset = isUsdc ? "USDC" : code || issuer ? `${shown(code ?? "an asset", 12)}` : "XLM";
  if (amount) {
    notes.push(
      isUsdc
        ? `The link asks for ${shown(amount)} USDC. Enter the amount yourself.`
        : `The link asks for ${shown(amount)} ${asset}, not USDC. Enter the amount yourself.`,
    );
  } else if (!isUsdc && (code || issuer)) {
    notes.push(`The link asks to be paid in ${asset}, not USDC.`);
  }

  if (!memo) {
    // A type with no memo means the memo went missing on the way.
    if (memoType !== null) {
      return refuse(
        "This link says it has a memo but does not include one. Ask the sender for it.",
      );
    }
    return { ok: true, scheme: "stellar", address: to.address, notes };
  }

  // A memo rides in an M... address, and an M... address already carries one: two ids would be
  // two answers to "which deposit is this".
  if (to.muxed) {
    return refuse(
      "This link has a memo and an address that already carries one (it starts with M). Ask the sender which is right.",
    );
  }
  // The spec's default memo type is text. Text, hash and return memos have nowhere to go on
  // these routes, and are refused rather than dropped.
  if ((memoType ?? "MEMO_TEXT") !== "MEMO_ID") return refuse(MEMO_TEXT_REFUSED);
  const carried = applyMemo(to.address, memo);
  if (!carried?.ok) return refuse(carried?.error ?? NOT_A_LINK);
  notes.push(`The memo ${memo.trim()} from the link is carried in this address.`);
  return {
    ok: true,
    scheme: "stellar",
    address: carried.address,
    memo: { base: to.address, id: memo.trim() },
    notes,
  };
}

// ---------------------------------------------------------------------------
// EIP-681 (EVM)
// ---------------------------------------------------------------------------

function readEip681(rawHead: string, params: URLSearchParams): PaymentLink {
  // The decoded text is what gets read, so `0xabc%40...` is not a second, unchecked address.
  let head: string;
  try {
    head = decodeURIComponent(rawHead);
  } catch {
    return refuse(NOT_A_LINK);
  }
  head = head.replace(/^pay-/i, "");
  const slash = head.indexOf("/");
  const target = slash === -1 ? head : head.slice(0, slash);
  const fn = slash === -1 ? "" : head.slice(slash + 1);
  // A slash with no function after it is neither a plain send nor a transfer.
  if (slash !== -1 && fn === "") return refuse(NOT_A_LINK);
  const at = target.indexOf("@");
  const targetAddress = at === -1 ? target : target.slice(0, at);
  const chain = at === -1 ? "" : target.slice(at + 1);

  if (!EVM_ADDRESS.test(targetAddress)) {
    return refuse(
      /^[0-9A-Za-z.-]+\.[A-Za-z]{2,}$/.test(targetAddress)
        ? "This link names the recipient by a name (ENS). Ask for their 0x address."
        : "The address in this link is not a 0x address followed by 40 hex characters.",
    );
  }
  if (chain !== "" && !/^\d{1,15}$/.test(chain)) return refuse(NOT_A_LINK);
  // Anything but a plain send or a token `transfer` is something else: `approve` and
  // `transferFrom` name a spender, the most dangerous thing to mistake for a recipient.
  if (fn !== "" && fn !== "transfer") {
    return refuse(`This link asks the wallet to ${shown(fn, 24)}, not to send a payment.`);
  }

  const notes: string[] = [];
  let address = targetAddress;
  if (fn === "transfer") {
    const named = params.getAll("address");
    // In a token transfer the address before the `@` is the token, not the person paid. Without
    // a recipient of its own, the only address left is the token's: refuse, never fall back to it.
    if (named.length === 0) {
      return refuse(
        "This link names a token but not who gets it, so there is no recipient to use.",
      );
    }
    if (named.length > 1) return refuse("This link names more than one recipient.");
    address = named[0] ?? "";
    if (!EVM_ADDRESS.test(address)) {
      return refuse(
        "The recipient in this link is not a 0x address followed by 40 hex characters.",
      );
    }
    notes.push(`The link names the token contract ${shown(targetAddress, 10)}. Check it is USDC.`);
    const units = params.get("uint256");
    if (units) {
      notes.push(
        `The link asks for ${shown(units)} in the token's smallest unit. Enter the amount yourself.`,
      );
    }
  } else {
    // Only a token transfer has a recipient of its own. Here the target is the recipient, and a
    // second address beside it would be a second answer to who is paid.
    if (params.has("address")) return refuse("This link names more than one recipient.");
    const value = params.get("value");
    if (value) {
      notes.push(
        `The link asks for ${shown(value)} of the chain's own coin, not USDC. Enter the amount yourself.`,
      );
    }
  }
  if (chain) {
    const known = evmChainForChainId(Number(chain));
    // On a chain this knows, the recipient is held to that chain's rules: not the USDC token
    // contract or one of Circle's, not a burn address. The form checks again for its own chain.
    const check = known ? checkAddressOn(known, address) : null;
    if (check && !check.ok) {
      return refuse(check.error ?? "The recipient in this link cannot be used.");
    }
    notes.push(
      known
        ? `The link is for ${known.name}. Check that is where you are sending.`
        : `The link is for chain ${chain}. Check that is where you are sending.`,
    );
  }
  return { ok: true, scheme: "evm", address, notes };
}

// ---------------------------------------------------------------------------
// Solana Pay
// ---------------------------------------------------------------------------

function readSolanaPay(path: string, params: URLSearchParams): PaymentLink {
  // The recipient is the path itself, base58 and case-sensitive. Nothing in one needs decoding.
  if (path === "") return refuse("This link has no recipient.");
  if (!SOLANA_ADDRESS.test(path)) {
    return refuse("The recipient in this link is not a Solana address.");
  }

  const token = only(params, "spl-token");
  const amount = only(params, "amount");
  const memo = only(params, "memo");
  if ([token, amount, memo].includes(undefined)) return refuse(TWICE);
  // Anything but Circle's USDC is another token (wrapped SOL is not dollars).
  if (token && token !== USDC_MINT_MAINNET) {
    return refuse("This link is for a token other than USDC, which Xebra does not send here.");
  }
  const notes: string[] = [];
  if (amount) {
    notes.push(
      token
        ? `The link asks for ${shown(amount)} USDC. Enter the amount yourself.`
        : `The link asks for ${shown(amount)} SOL, not USDC. Enter the amount yourself.`,
    );
  }
  // A Solana memo has no field here: it is shown so it is not silently lost.
  if (memo) notes.push(`The link has a memo (${shown(memo)}) that Xebra cannot attach on Solana.`);
  // A shop can put a reference here to find the payment. It is not attached, so it is said.
  if (params.has("reference")) {
    notes.push(
      "The link has a payment reference that Xebra does not attach. Tell the receiver you have paid.",
    );
  }
  return { ok: true, scheme: "solana", address: path, notes };
}
