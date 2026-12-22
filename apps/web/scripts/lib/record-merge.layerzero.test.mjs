import { expect, it } from "vitest";
import { mergeRows, totalsOf } from "./record-merge.mjs";

const usdc = {
  id: "base:0x333",
  source: "base",
  domain: 27,
  proof: "contract",
  sourceTx: "0x333",
  at: "2026-12-17T02:00:00Z",
  amount: 100,
  xebraFee: 0.02,
  feeRule: "default",
};

// A row that names its own destination, as a LayerZero send does: there is no CCTP domain.
const usdt0 = {
  id: "lz:arbitrum:0x111",
  coin: "USDT0",
  source: "arbitrum",
  to: "stellar",
  domain: null,
  proof: "layerzero",
  sourceTx: "0x111",
  at: "2026-12-17T01:00:00Z",
  amount: 50,
  xebraFee: 0.015,
  feeRule: "default",
};

it("a row with no coin is USDC, and one that names its destination keeps it", () => {
  const merged = mergeRows([usdc, usdt0], { 27: "stellar" });
  expect(merged.length).toBe(2);
  const byId = Object.fromEntries(merged.map((t) => [t.id, t]));
  expect(byId["base:0x333"].coin).toBe("USDC");
  expect(byId["lz:arbitrum:0x111"].coin).toBe("USDT0");
  expect(byId["lz:arbitrum:0x111"].to).toBe("stellar");
});

it("a coin's amounts are only ever totalled with that coin's", () => {
  const totals = totalsOf(mergeRows([usdc, usdt0], { 27: "stellar" }));
  expect(totals.transfers).toBe(2);
  // The headline figures are USDC's alone: 50 USDT0 does not become 150 dollars.
  expect(totals.usdcSent).toBe(100);
  expect(totals.xebraFees).toBe(0.02);
  expect(totals.byCoin).toEqual({
    USDC: { transfers: 1, sent: 100, xebraFees: 0.02 },
    USDT0: { transfers: 1, sent: 50, xebraFees: 0.015 },
  });
  expect(totals.bySource.arbitrum).toEqual({ transfers: 1, usdcSent: 0, xebraFees: 0 });
  expect(totals.routes).toBe(2);
  // Fee rules count USDC's fees only, so a rule's revenue is not a mixed figure.
  expect(totals.byFeeRule).toEqual({ default: { transfers: 1, xebraFees: 0.02 } });
});

it("a record with only USDC totals exactly as before", () => {
  const totals = totalsOf(mergeRows([usdc], { 27: "stellar" }));
  expect(totals.usdcSent).toBe(100);
  expect(totals.xebraFees).toBe(0.02);
  expect(totals.byCoin).toEqual({ USDC: { transfers: 1, sent: 100, xebraFees: 0.02 } });
});

it("with nothing recorded the headline figures are zero", () => {
  const totals = totalsOf([]);
  expect(totals.usdcSent).toBe(0);
  expect(totals.xebraFees).toBe(0);
  expect(totals.byCoin).toEqual({});
});

it("two copies of one LayerZero send are one transfer", () => {
  const merged = mergeRows([usdt0, { ...usdt0, proof: "fee-payment" }], {});
  expect(merged.length).toBe(1);
  // The stronger proof stays.
  expect(merged[0].proof).toBe("layerzero");
});
