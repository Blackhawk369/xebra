import assert from "node:assert/strict";
import test from "node:test";
import { parseLayerZeroSend } from "./chain-readers.mjs";
import { mergeRows, totalsOf } from "./record-merge.mjs";

test("LayerZero send rows carry their coin and totals stay per coin", () => {
  const lzRow = parseLayerZeroSend({
    coin: "USDT0",
    source: "arbitrum",
    to: "stellar",
    sourceTx: "0x1111111111111111111111111111111111111111111111111111111111111111",
    deliveryTx: "2222222222222222222222222222222222222222222222222222222222222222",
    at: "2026-12-17T01:00:00Z",
    sender: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    amount: 50,
    xebraFee: 0.01,
  });
  assert.ok(lzRow);
  assert.equal(lzRow.coin, "USDT0");
  assert.equal(lzRow.proof, "layerzero");

  const usdcRow = {
    id: "base:0x333",
    source: "base",
    domain: 27,
    proof: "contract",
    sourceTx: "0x333",
    at: "2026-12-17T02:00:00Z",
    amount: 100,
    xebraFee: 0.01,
  };

  const merged = mergeRows([usdcRow, lzRow], { 27: "stellar" });
  assert.equal(merged.length, 2);
  assert.equal(merged[0].coin, "USDC");
  assert.equal(merged[1].coin, "USDT0");
  assert.equal(merged[1].to, "stellar");

  const totals = totalsOf(merged);
  assert.equal(totals.transfers, 2);
  assert.equal(totals.usdcSent, 100);
  assert.deepEqual(totals.byCoin, {
    USDC: { transfers: 1, sent: 100 },
    USDT0: { transfers: 1, sent: 50 },
  });
});
