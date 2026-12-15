import { EVM_CHAINS, isEvmChainId } from "@xebra/sdk/core";
import type { RecordedTransfer } from "../../lib/transfers-record";

/**
 * The `/claim` link for a transfer whose delivery the record has not seen, in the form
 * `app/claim/claim-client.tsx` reads (`tx`, and `src` for any chain but Stellar), or null when the
 * claim page could not open it. Pure, so it is tested without the page.
 *
 * Only what the claim page can actually do gets a link: a source it looks up, a transaction in the
 * form it fills in, and a destination it mints on (EVM chains, Solana, Sui, Stellar; an unknown
 * destination is read from Circle's message there).
 */

const STELLAR_HASH = /^[0-9a-f]{64}$/;
const EVM_HASH = /^0x[0-9a-f]{64}$/;
const SUI_DIGEST = /^[1-9A-HJ-NP-Za-km-z]{32,64}$/;
const SOLANA_SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;

/** Non-EVM sources the claim page opens: their CCTP domain and how their transaction is written. */
const OTHER_SOURCES: Record<string, { src: string | null; form: RegExp; lower: boolean }> = {
  stellar: { src: null, form: STELLAR_HASH, lower: true },
  sui: { src: "8", form: SUI_DIGEST, lower: false },
  solana: { src: "5", form: SOLANA_SIGNATURE, lower: false },
  aptos: { src: "9", form: EVM_HASH, lower: true },
};

/** Where the claim page can submit the mint. */
function finishableDestination(to: string, source: string): boolean {
  if (to === source) return false;
  return to === "stellar" || to === "sui" || to === "solana" || isEvmChainId(to);
}

export function finishHref(
  t: Pick<RecordedTransfer, "source" | "to" | "sourceTx" | "deliveryTx">,
  /** Sources this deployment has switched off (`sui`, `solana`, `aptos`): the claim page refuses them. */
  sourcesOff: ReadonlySet<string> = new Set(),
): string | null {
  if (t.deliveryTx) return null;
  if (sourcesOff.has(t.source)) return null;
  if (t.to !== null && !finishableDestination(t.to, t.source)) return null;

  const other = OTHER_SOURCES[t.source];
  const evm = isEvmChainId(t.source) ? EVM_CHAINS[t.source] : null;
  const how =
    other ?? (evm ? { src: String(evm.cctpDomainId), form: EVM_HASH, lower: true } : null);
  if (!how) return null;

  const tx = how.lower ? t.sourceTx.trim().toLowerCase() : t.sourceTx.trim();
  if (!how.form.test(tx)) return null;
  const query = new URLSearchParams({ tx });
  if (how.src !== null) query.set("src", how.src);
  return `/claim?${query}`;
}
