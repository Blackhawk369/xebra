import { formatUsdcAmount } from "@xebra/sdk/core";
import { notFound } from "next/navigation";
import { SiteFooter } from "../../components/site/site-footer";
import { ContentHeader } from "../../components/site/site-nav";
import { env } from "../../lib/env";
import {
  maxUsdcBase,
  relayerSecret,
  suiEvmDestinations,
  suiSendsToSolana,
  suiStellarEnabled,
} from "../../lib/sui-stellar/config";
import { SuiClient } from "./sui-client";

// Built once: the switch, the cap and the relayer are Vercel env values, which only change with a
// new deployment.
export const dynamic = "force-static";

export default function SuiPage() {
  if (!suiStellarEnabled()) notFound();
  const cap = maxUsdcBase();
  return (
    <>
      <ContentHeader current="/sui" />
      <SuiClient
        maxUsdc={cap === null ? null : formatUsdcAmount(cap)}
        relayerEnabled={relayerSecret() !== null}
        evmDestinations={suiEvmDestinations().map((c) => c.id)}
        solana={suiSendsToSolana()}
      />
      <SiteFooter wrapperContractId={env.cctpWrapperContractId} contractLabel="Stellar contract" />
    </>
  );
}
