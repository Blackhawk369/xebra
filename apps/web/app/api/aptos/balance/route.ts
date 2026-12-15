import { aptosEnabled, notFound } from "../../../../lib/aptos/config";
import { aptosUsdcBalance } from "../../../../lib/aptos/node";

/**
 * The USDC an Aptos account holds, for "Balance … · Max" on the send screen: `GET ?owner=0x…`.
 * A read of public chain state through the same node the build uses; nothing is signed or sent.
 * The browser reads it here because the node's address and key are the server's.
 */
export const dynamic = "force-dynamic";

const OWNER = /^0x[0-9a-fA-F]{1,64}$/;
const NO_STORE = { "cache-control": "no-store" };

export async function GET(request: Request): Promise<Response> {
  if (!aptosEnabled()) return notFound();
  const owner = new URL(request.url).searchParams.get("owner")?.trim() ?? "";
  if (!OWNER.test(owner)) {
    return Response.json(
      { error: "Give owner, an Aptos account address starting with 0x." },
      { status: 400, headers: NO_STORE },
    );
  }
  try {
    const units = await aptosUsdcBalance(owner);
    return Response.json({ usdc: units.toString() }, { headers: NO_STORE });
  } catch {
    return Response.json(
      { error: "Could not read the balance from Aptos right now." },
      { status: 502, headers: NO_STORE },
    );
  }
}
