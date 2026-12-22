#!/usr/bin/env node
/**
 * Read-only demo: check whether a Stellar G... or M... address can receive native USDC.
 * Performs a single public Horizon GET; nothing is signed or submitted.
 *
 * Usage:
 *   node apps/web/scripts/demo/check-stellar-receiver.mjs <G-or-M-address>
 */
import { pathToFileURL } from "node:url";
import { StrKey } from "@stellar/stellar-sdk";

const HORIZON = "https://horizon.stellar.org";
const USDC_ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

/** Decodes a G... or M... Stellar address into its base G... account and optional muxed id. */
export function parseStellarReceiver(address) {
  const clean = String(address ?? "").trim();
  if (StrKey.isValidEd25519PublicKey(clean)) {
    return { kind: "account", account: clean, muxedId: null };
  }
  if (StrKey.isValidMed25519PublicKey(clean)) {
    const raw = StrKey.decodeMed25519PublicKey(clean);
    const account = StrKey.encodeEd25519PublicKey(Buffer.from(raw.subarray(0, 32)));
    const muxedId = Buffer.from(raw.subarray(32, 40)).readBigUInt64BE(0).toString();
    return { kind: "muxed", account, muxedId };
  }
  throw new Error(`Not a valid Stellar G... or M... address: ${clean}`);
}

/** Summarizes USDC readiness from a Horizon account JSON object (or null if 404). */
export function inspectUsdcHolding(horizonAccount) {
  if (!horizonAccount) {
    return { exists: false, hasTrustline: false, authorized: false, limit: null, balance: null };
  }
  const line = (horizonAccount.balances ?? []).find(
    (b) => b.asset_type !== "native" && b.asset_code === "USDC" && b.asset_issuer === USDC_ISSUER,
  );
  if (!line) {
    return { exists: true, hasTrustline: false, authorized: false, limit: null, balance: null };
  }
  return {
    exists: true,
    hasTrustline: true,
    authorized: line.is_authorized !== false,
    limit: line.limit ?? null,
    balance: line.balance ?? null,
  };
}

async function main() {
  const input = process.argv[2]?.trim();
  if (!input) {
    console.error("Usage: node apps/web/scripts/demo/check-stellar-receiver.mjs <G-or-M-address>");
    process.exit(1);
  }
  const parsed = parseStellarReceiver(input);
  const res = await fetch(`${HORIZON}/accounts/${encodeURIComponent(parsed.account)}`);
  const acct = res.status === 404 ? null : res.ok ? await res.json() : null;
  if (!res.ok && res.status !== 404) {
    console.error(`Horizon returned HTTP ${res.status}`);
    process.exit(1);
  }
  const status = inspectUsdcHolding(acct);
  if (parsed.kind === "muxed") {
    console.log(`Muxed address: ${input}`);
    console.log(`Base account:  ${parsed.account}`);
    console.log(`Muxed ID:      ${parsed.muxedId}`);
  } else {
    console.log(`Account:       ${parsed.account}`);
  }
  console.log(`Exists:        ${status.exists ? "yes" : "no"}`);
  console.log(`USDC line:     ${status.hasTrustline ? "yes" : "no"}`);
  console.log(`Authorised:    ${status.authorized ? "yes" : "no"}`);
  console.log(`Limit:         ${status.limit ?? "n/a"}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
