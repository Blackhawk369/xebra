/**
 * What a transfer costs and what arrives. Read-only: nothing is built or signed.
 *
 *   npx tsx examples/quote.ts stellar base 25
 */
import { XebraApiError, createXebraClient, isChainId } from "@xebra/sdk";

const [from = "stellar", to = "base", amount = "25"] = process.argv.slice(2);
if (!isChainId(from) || !isChainId(to)) {
  console.error(
    `Unknown chain: ${isChainId(from) ? to : from}. See examples/routes.ts for the list.`,
  );
  process.exit(1);
}

const xebra = createXebraClient();
try {
  const quote = await xebra.quote({ from, to, amount });
  console.log(`${quote.amount} USDC from ${quote.from} to ${quote.to} (${quote.speed})`);
  console.log(`Recipient gets: ${quote.recipientGets} USDC`);
  console.log(`Fees: ${quote.fees.total} USDC`);
  console.log(`Limits: at least ${quote.minimum}, at most ${quote.maximum ?? "no limit"}`);
  console.log(`Price holds until ${quote.expiresAt}`);
} catch (err) {
  // Errors carry a stable code and a sentence meant for a person.
  if (err instanceof XebraApiError) {
    console.error(`${err.code}: ${err.message}`);
    process.exit(1);
  }
  throw err;
}
