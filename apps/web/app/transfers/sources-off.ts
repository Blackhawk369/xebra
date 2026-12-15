import { aptosEnabled } from "../../lib/aptos/config";
import { solanaSourceEnabled } from "../../lib/solana-source/config";
import { suiStellarEnabled } from "../../lib/sui-stellar/config";

/** Sources the claim page refuses on this deployment, so no page offers a button that fails. */
export function sourcesOff(): ReadonlySet<string> {
  const off = new Set<string>();
  if (!suiStellarEnabled()) off.add("sui");
  if (!solanaSourceEnabled()) off.add("solana");
  if (!aptosEnabled()) off.add("aptos");
  return off;
}
