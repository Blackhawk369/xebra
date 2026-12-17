/**
 * Where a transfer is, from the chain it was burned on and the burn's transaction hash (or Sui
 * digest). Read-only: it never builds or signs the claim a stuck transfer may need.
 *
 *   npx tsx examples/track.ts base 0x...
 *   npx tsx examples/track.ts base 0x... --wait   # poll until it settles
 */
import { XebraApiError, createXebraClient, isChainId } from "@xebra/sdk";

const [chain, tx, flag] = process.argv.slice(2);
if (!chain || !tx || !isChainId(chain)) {
  console.error("Usage: track.ts <chain> <burn tx hash> [--wait]");
  process.exit(1);
}

const xebra = createXebraClient();
try {
  const status =
    flag === "--wait" ? await xebra.waitForDelivery(chain, tx) : await xebra.getTransfer(chain, tx);
  console.log(`State: ${status.state}`);
  if (status.deliveryTx) console.log(`Delivered in: ${status.deliveryTx}`);
  if (status.reason) console.log(`Circle says: ${status.reason}`);
  if (status.state === "needs_claim" && status.claimUrl) {
    console.log(`The recipient can finish it at ${status.claimUrl}`);
  }
} catch (err) {
  if (err instanceof XebraApiError) {
    console.error(`${err.code}: ${err.message}`);
    process.exit(1);
  }
  throw err;
}
