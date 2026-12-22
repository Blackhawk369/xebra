import { type EvmChainId, isEvmChainId } from "@xebra/sdk/core";

/**
 * Lightweight localStorage recall helpers used by `HomeClient` so a transfer saved in this browser
 * resumes on reload without statically importing every chain's send form and wallet SDK on `/`.
 *
 * Keys and validation match the forms that write them (`sui-client.tsx`, `sui-evm.tsx`,
 * `aptos-bridge-form.tsx`, `solana-bridge-form.tsx`).
 */

const SUI_STELLAR_KEY = "xebra.sui-stellar.digest";
const SUI_EVM_KEY = "xebra.sui-evm.transfer";
const SUI_DIGEST = /^[1-9A-HJ-NP-Za-km-z]{32,64}$/;

const APTOS_KEY = "xebra.aptos.transfer";
const APTOS_HASH = /^0x[0-9a-f]{64}$/;

const SOLANA_KEY = "xebra.solana-source.transfer";
const SOLANA_SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;

export type SuiForwardedId = EvmChainId | "solana";
export type AptosDestination = EvmChainId | "solana" | "stellar";
export type SolanaDestination = "stellar" | EvmChainId;

export interface RememberedSuiEvm {
  digest: string;
  chain: SuiForwardedId;
  at: number;
}

export interface RememberedAptos {
  tx: `0x${string}`;
  to: AptosDestination;
  at: number;
}

export interface RememberedSolana {
  tx: string;
  to: SolanaDestination;
  at: number;
}

const isSuiForwardedId = (v: string): v is SuiForwardedId => v === "solana" || isEvmChainId(v);

/** Only names this build knows: a newer server cannot make the page render a chain it lacks. */
export function isAptosDestination(v: unknown): v is AptosDestination {
  return v === "solana" || v === "stellar" || (typeof v === "string" && isEvmChainId(v));
}

export function recallSuiEvm(): RememberedSuiEvm | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.localStorage.getItem(SUI_EVM_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<RememberedSuiEvm>;
    return typeof v.digest === "string" &&
      SUI_DIGEST.test(v.digest) &&
      typeof v.chain === "string" &&
      isSuiForwardedId(v.chain)
      ? { digest: v.digest, chain: v.chain, at: typeof v.at === "number" ? v.at : 0 }
      : null;
  } catch {
    return null;
  }
}

export function hasRememberedSuiTransfer(): boolean {
  try {
    if (typeof window === "undefined") return false;
    const fromUrl = new URLSearchParams(window.location.search).get("tx")?.trim() ?? "";
    if (SUI_DIGEST.test(fromUrl)) return true;
    const stellar = window.localStorage.getItem(SUI_STELLAR_KEY);
    if (stellar && SUI_DIGEST.test(stellar)) return true;
    return recallSuiEvm() !== null;
  } catch {
    return false;
  }
}

export function recallAptosTransfer(): RememberedAptos | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.localStorage.getItem(APTOS_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<RememberedAptos>;
    if (typeof v.tx !== "string" || !APTOS_HASH.test(v.tx) || !isAptosDestination(v.to)) {
      return null;
    }
    return { tx: v.tx as `0x${string}`, to: v.to, at: typeof v.at === "number" ? v.at : 0 };
  } catch {
    return null;
  }
}

export function recallSolanaTransfer(): RememberedSolana | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.localStorage.getItem(SOLANA_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<RememberedSolana>;
    const to = v.to;
    return typeof v.tx === "string" &&
      SOLANA_SIGNATURE.test(v.tx) &&
      typeof to === "string" &&
      (to === "stellar" || isEvmChainId(to))
      ? { tx: v.tx, to, at: typeof v.at === "number" ? v.at : 0 }
      : null;
  } catch {
    return null;
  }
}
