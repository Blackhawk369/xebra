import { STELLAR_CCTP_DOMAIN, evmChainForDomain } from "@xebra/sdk/core";

/**
 * Which part of `/claim` submits the mint, and, for a mint on Stellar, which server route prepares
 * it. Pure, so the page's choices can be tested without loading any wallet.
 */

/** Stellar's CCTP domain: a message addressed here is minted from a Stellar wallet. */
export const STELLAR_DOMAIN: number = STELLAR_CCTP_DOMAIN;
const SOLANA_DOMAIN = 5;
const SUI_DOMAIN = 8;
const APTOS_DOMAIN = 9;

const EVM_HASH = /^0x[0-9a-f]{64}$/;
/** A Sui transaction digest: base58, never lower-cased. */
const SUI_DIGEST = /^[1-9A-HJ-NP-Za-km-z]{32,64}$/;
/** A Solana transaction signature: base58, never lower-cased. */
const SOLANA_SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;

export type ClaimKind = "evm" | "sui" | "solana" | "stellar" | "unsupported";

/**
 * The claim for an attested message. What the server read from the message (`evm`, `sui`) comes
 * first, as it always has; then the destination domain itself.
 */
export function claimKind(a: {
  destinationDomain: number;
  evm?: unknown;
  sui?: unknown;
}): ClaimKind {
  if (a.evm) return "evm";
  if (a.sui) return "sui";
  if (a.destinationDomain === SOLANA_DOMAIN) return "solana";
  if (a.destinationDomain === STELLAR_DOMAIN) return "stellar";
  return "unsupported";
}

/** Where `claimOnStellar` asks for the unsigned mint, how that route names the burn, and the burn. */
export interface StellarClaimRoute {
  url: string;
  key: "digest" | "tx";
  tx: string;
}

/**
 * The route that prepares the Stellar mint of a burn made on `sourceDomain`, each chain's own, as
 * the forms use them: Sui `/api/sui-stellar/claim`, Solana `/api/solana-source/claim`, Aptos
 * `/api/aptos/claim`, and any EVM chain `/api/stellar-inbound/claim?src=` (as `evm-stellar-panel`
 * does). Null when no route takes that chain, or the transaction is not in that chain's form.
 */
export function stellarClaimRoute(sourceDomain: number, rawTx: string): StellarClaimRoute | null {
  const trimmed = rawTx.trim();
  if (sourceDomain === SUI_DOMAIN) {
    return SUI_DIGEST.test(trimmed)
      ? { url: "/api/sui-stellar/claim", key: "digest", tx: trimmed }
      : null;
  }
  if (sourceDomain === SOLANA_DOMAIN) {
    return SOLANA_SIGNATURE.test(trimmed)
      ? { url: "/api/solana-source/claim", key: "digest", tx: trimmed }
      : null;
  }
  const hash = trimmed.toLowerCase();
  if (!EVM_HASH.test(hash)) return null;
  if (sourceDomain === APTOS_DOMAIN) return { url: "/api/aptos/claim", key: "tx", tx: hash };
  const chain = Number.isInteger(sourceDomain) ? evmChainForDomain(sourceDomain) : null;
  if (!chain) return null;
  return {
    url: `/api/stellar-inbound/claim?src=${chain.cctpDomainId}`,
    key: "tx",
    tx: hash,
  };
}
