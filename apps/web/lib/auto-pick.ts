import { EVM_CHAINS, isEvmChainId } from "@xebra/sdk/core";
import { addressKind } from "./address-family";
import { familyOfChain } from "./beneficiaries";

/**
 * The chains filled in for people: From from the wallet they connect, To from the address they
 * paste. Both are defaults the page shows with a way to change them, never a lock, and both only
 * ever pick a route this deployment has on (`sources` and `options` come from the route map).
 */

/** A connected wallet, as far as the pick needs it. */
export interface WalletSeen {
  family: "stellar" | "solana" | "evm" | "sui" | "aptos";
  /** EVM only: the network the wallet is on. */
  chainId?: number | undefined;
}

/** The source a newly connected wallet means, or null when it is not one this page sends from. */
export function sourceForWallet(w: WalletSeen, sources: readonly string[]): string | null {
  let id: string | null = w.family;
  if (w.family === "evm") {
    id =
      w.chainId === undefined
        ? null
        : (Object.values(EVM_CHAINS).find((c) => c.chainId === w.chainId)?.id ?? null);
  }
  return id && sources.includes(id) ? id : null;
}

/**
 * Where an EVM address goes when To is not an EVM chain yet: the most-used EVM destination on
 * offer. Base leads Xebra's public transfers record (6 of 12 EVM-bound transfers on 2026-12-15);
 * the rest follow by how widely their USDC is held. A chain not listed comes after, in route order.
 */
const EVM_PREFERENCE = ["base", "arbitrum", "ethereum", "polygon", "optimism", "avalanche"];

/**
 * The chain a pasted address belongs to, when it is not the one picked and the route is on; null
 * when the pick already fits, the address is not whole, the route is off, or the address fits
 * Sui and Aptos alike with both on offer (the person picks; the shapes are the same).
 */
export function autoDestination(
  address: string,
  to: string,
  from: string,
  options: readonly string[],
): string | null {
  const kind = addressKind(address);
  if (!kind) return null;
  const family = familyOfChain(to);
  if (kind === "evm") {
    if (family === "evm") return null;
    const evm = options.filter((c) => isEvmChainId(c));
    const ranked = [...evm].sort((a, b) => rank(a) - rank(b));
    return ranked[0] ?? null;
  }
  if (kind === "hex64") {
    if (family === "sui" || family === "aptos") return null;
    const fits = options.filter((c) => c === "sui" || c === "aptos");
    return fits.length === 1 ? (fits[0] ?? null) : null;
  }
  if (family === kind || kind === from) return null;
  return options.includes(kind) ? kind : null;
}

function rank(chain: string): number {
  const i = EVM_PREFERENCE.indexOf(chain);
  return i === -1 ? EVM_PREFERENCE.length : i;
}

/**
 * The last To the page chose from an address, kept across the form that changes with it (a new
 * destination can mean a new form). The line "Sending to Base. Change" shows while the field still
 * holds that address on that chain; an address is switched for at most once, so after the person
 * changes the chain back the page never moves it again.
 */
let picked: { address: string; chain: string } | null = null;

export function notePicked(address: string, chain: string): void {
  picked = { address: address.trim(), chain };
}

/** Whether this address was already switched for (it is never switched for twice). */
export const wasPicked = (address: string): boolean => picked?.address === address.trim();

/** Whether the page chose `to` for this address, so the line saying so shows. */
export const pickedHere = (address: string, to: string): boolean =>
  picked !== null && picked.address === address.trim() && picked.chain === to;
