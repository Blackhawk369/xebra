#!/usr/bin/env node
/**
 * Read-only demo: verify a CCTP delivery from its Stellar transaction hash using Horizon only.
 *
 * Usage:
 *   node apps/web/scripts/demo/verify-delivery.mjs <stellar-tx-hash>
 */
import { pathToFileURL } from "node:url";
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { DOMAINS } from "../lib/chain-readers.mjs";

const HORIZON = "https://horizon.stellar.org";
const HEADER_LEN = 148;
const BODY_FIXED_LEN = 228;
const HOOK_HEADER = 32;

function formatUsdc(units) {
  const whole = units / 1_000_000n;
  const frac = (units % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac.length < 2 ? frac.padEnd(2, "0") : frac}` : `${whole}.00`;
}

/** Extracts CCTP V2 delivery details from a Horizon operations list, or returns null. */
export function extractDeliveryFromOps(ops) {
  for (const op of ops ?? []) {
    if (op?.type !== "invoke_host_function" || !op.transaction_successful) continue;
    const [, fn, message] = op.parameters ?? [];
    if (fn?.type !== "Sym" || message?.type !== "Bytes") continue;
    const name = scValToNative(xdr.ScVal.fromXDR(fn.value, "base64"));
    if (name !== "mint_and_forward" && name !== "receive_message") continue;
    const buf = Buffer.from(scValToNative(xdr.ScVal.fromXDR(message.value, "base64")));
    if (buf.length < HEADER_LEN + BODY_FIXED_LEN) continue;
    if (buf.readUInt32BE(0) !== 1) continue;
    const sourceDomain = buf.readUInt32BE(4);
    const destinationDomain = buf.readUInt32BE(8);
    if (destinationDomain !== 27) continue;
    const nonce = `0x${buf.subarray(12, 44).toString("hex")}`;
    const body = buf.subarray(HEADER_LEN);
    const amount = BigInt(`0x${body.subarray(68, 100).toString("hex")}`);
    const feeExecuted = BigInt(`0x${body.subarray(196, 228).toString("hex")}`);
    const hook = body.subarray(BODY_FIXED_LEN);
    const recipient =
      hook.length > HOOK_HEADER ? hook.subarray(HOOK_HEADER).toString("utf8") : null;
    return {
      fn: name,
      sourceChain: DOMAINS[sourceDomain] ?? `domain-${sourceDomain}`,
      sourceDomain,
      amountUsdc: formatUsdc(amount),
      nonce,
      circleFeeUsdc: formatUsdc(feeExecuted),
      recipient,
    };
  }
  return null;
}

async function main() {
  const hash = process.argv[2]?.trim();
  if (!hash) {
    console.error("Usage: node apps/web/scripts/demo/verify-delivery.mjs <stellar-tx-hash>");
    process.exit(1);
  }
  const res = await fetch(
    `${HORIZON}/transactions/${encodeURIComponent(hash)}/operations?limit=20`,
  );
  if (!res.ok) {
    console.error(`Transaction not found on Stellar Horizon (HTTP ${res.status}).`);
    process.exit(1);
  }
  const data = await res.json();
  const delivery = extractDeliveryFromOps(data?._embedded?.records ?? []);
  if (!delivery) {
    console.error(`Transaction ${hash} is not a CCTP mint into Stellar.`);
    process.exit(1);
  }
  console.log(`Source chain: ${delivery.sourceChain} (domain ${delivery.sourceDomain})`);
  console.log(`Amount:       ${delivery.amountUsdc} USDC`);
  console.log(`Circle fee:   ${delivery.circleFeeUsdc} USDC`);
  console.log(`Nonce:        ${delivery.nonce}`);
  console.log(`Recipient:    ${delivery.recipient ?? "(not in hook)"}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
