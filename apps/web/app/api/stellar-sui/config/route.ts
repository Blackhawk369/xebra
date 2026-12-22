import { stellarSuiRelayOn } from "../../../../lib/stellar-sui/relayer";

/**
 * Whether Xebra pays the Sui gas for Stellar to Sui transfers here, so the Stellar form knows to
 * offer the "Pay the Sui network fee for me" box. Always 200; nothing secret.
 */
// Built once: env values only change with a new deployment.
export const dynamic = "force-static";

export function GET(): Response {
  return Response.json({ relayer: stellarSuiRelayOn() });
}
