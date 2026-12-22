import assert from "node:assert/strict";
import { test } from "vitest";
import { inspectUsdcHolding, parseStellarReceiver } from "./check-stellar-receiver.mjs";

const G = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const M = "MAAAAAAAAAAAJURAAB2X52XFQP6FBXLGT6LWOOWMEXWHEWBDVRZ7V5WH34Y22MPFBHUHY";
const USDC_ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

test("parseStellarReceiver decodes G and M addresses", () => {
  const g = parseStellarReceiver(G);
  assert.deepEqual(g, { kind: "account", account: G, muxedId: null });

  const m = parseStellarReceiver(M);
  assert.equal(m.kind, "muxed");
  assert.ok(m.account.startsWith("G"));
  assert.ok(m.muxedId !== null);

  assert.throws(() => parseStellarReceiver("not-an-address"));
});

test("inspectUsdcHolding reports existence, trustline, authorization, and limit", () => {
  assert.equal(inspectUsdcHolding(null).exists, false);
  const ok = inspectUsdcHolding({
    balances: [
      {
        asset_type: "credit_alphanum4",
        asset_code: "USDC",
        asset_issuer: USDC_ISSUER,
        balance: "10.0000000",
        limit: "1000.0000000",
        is_authorized: true,
      },
    ],
  });
  assert.deepEqual(ok, {
    exists: true,
    hasTrustline: true,
    authorized: true,
    limit: "1000.0000000",
    balance: "10.0000000",
  });
});
