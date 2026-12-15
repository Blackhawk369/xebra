import { SUI_ADDRESS, SUI_CCTP_IDS } from "@xebra/sdk/build";
import { suiClient } from "../../../../lib/sui-stellar/client";
import { notFound, suiStellarEnabled } from "../../../../lib/sui-stellar/config";

/**
 * The USDC a Sui address holds, for "Balance … · Max" on the send screen: `GET ?owner=0x…`. Both
 * kinds of holding count (coin objects and the address balance), as the burn's own check counts
 * them. A read of public chain state; nothing is signed or sent. The browser has no Sui node of
 * its own, so it reads through the server's.
 */
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

export async function GET(request: Request): Promise<Response> {
  if (!suiStellarEnabled()) return notFound();
  const owner = new URL(request.url).searchParams.get("owner")?.trim() ?? "";
  if (!SUI_ADDRESS.test(owner)) {
    return Response.json(
      { error: "Give owner, a Sui address: 0x and 64 hex characters." },
      { status: 400, headers: NO_STORE },
    );
  }
  try {
    const { balance } = await suiClient().core.getBalance({
      owner,
      coinType: SUI_CCTP_IDS.usdcType,
    });
    const units = String(balance.balance);
    if (!/^\d+$/.test(units)) throw new Error("unexpected balance answer");
    return Response.json({ usdc: units }, { headers: NO_STORE });
  } catch {
    return Response.json(
      { error: "Could not read the balance from Sui right now." },
      { status: 502, headers: NO_STORE },
    );
  }
}
