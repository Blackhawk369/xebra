import { describe, expect, it } from "vitest";
import { mergeRows, totalsOf } from "./record-merge.mjs";

const DOMAINS = { 5: "solana", 8: "sui", 15: "monad", 27: "stellar" };
const row = (over = {}) => ({
  id: "stellar:0xab",
  source: "stellar",
  proof: "contract",
  sourceTx: "a09a",
  sourceTxUrl: "https://stellar.expert/explorer/public/tx/a09a",
  at: "2026-10-01T14:58:32Z",
  domain: 5,
  amount: 100,
  xebraFee: 0.138352,
  ...over,
});

describe("merging the record's rows", () => {
  it("names the destination and writes every time the same way", () => {
    const [t] = mergeRows([row()], DOMAINS);
    expect(t.to).toBe("solana");
    expect(t.at).toBe("2026-10-01T14:58:32.000Z");
  });

  it("keeps the first of two rows with one id, so a backfill row never replaces a live one", () => {
    const out = mergeRows([row({ amount: 100 }), row({ amount: 1 })], DOMAINS);
    expect(out).toHaveLength(1);
    expect(out[0].amount).toBe(100);
  });

  it("treats rows that share a burn or a mint as one transfer and keeps the stronger proof", () => {
    const listed = row({
      id: "sui:37cR",
      source: "sui",
      proof: "listed",
      sourceTx: "37cR",
      domain: 27,
      amount: 1,
      deliveryTx: "6717",
      deliveryTxUrl: "https://stellar.expert/explorer/public/tx/6717",
    });
    const relayed = row({
      id: "stellar-mint:6717",
      source: "sui",
      proof: "relayed",
      sourceTx: "6717",
      deliveryTx: "6717",
      domain: 27,
      amount: 1,
    });
    const out = mergeRows([listed, relayed], DOMAINS);
    expect(out).toHaveLength(1);
    expect(out[0].proof).toBe("relayed");
    // A third row for the same burn still finds the kept one.
    expect(mergeRows([listed, relayed, { ...listed, id: "sui:other" }], DOMAINS)).toHaveLength(1);
  });

  it("keeps the mint link the weaker twin had", () => {
    const contract = row();
    const listed = row({
      id: "stellar:a09a",
      proof: "listed",
      deliveryTx: "55dw",
      deliveryTxUrl: "https://solscan.io/tx/55dw",
    });
    const [t] = mergeRows([listed, contract], DOMAINS);
    expect(t.proof).toBe("contract");
    expect(t.deliveryTxUrl).toBe("https://solscan.io/tx/55dw");
  });

  it("sorts newest first and counts transfers, USDC, chains and routes", () => {
    const rows = mergeRows(
      [
        row(),
        row({
          id: "sui:F7",
          source: "sui",
          sourceTx: "F7",
          domain: 15,
          amount: 5,
          at: "2026-11-11T14:17:03Z",
        }),
        row({
          id: "base:0x1",
          source: "base",
          sourceTx: "0x1",
          domain: null,
          amount: null,
          xebraFee: 0.01,
          at: "2026-11-20T00:00:00Z",
        }),
      ],
      DOMAINS,
    );
    expect(rows.map((t) => t.id)).toEqual(["base:0x1", "sui:F7", "stellar:0xab"]);
    expect(totalsOf(rows)).toMatchObject({
      transfers: 3,
      usdcSent: 105,
      chains: 5, // stellar, solana, sui, monad, base
      routes: 2,
    });
  });
});

describe("an EVM transfer into Stellar found twice", () => {
  const payer = "4786d9b21d9fdab3d02634d3390232a42145d037";
  const mint = row({
    id: "stellar-mint:m1",
    source: "monad",
    proof: "relayed",
    sourceTx: "m1",
    deliveryTx: "m1",
    sender: `0x000000000000000000000000${payer}`,
    domain: 27,
    amount: 2499.74,
    xebraFee: null,
    at: "2026-12-04T08:50:34Z",
  });
  const fee = row({
    id: "monad:0xfee:3",
    source: "monad",
    proof: "fee-payment",
    sourceTx: "0xburn",
    feeTx: "0xfee",
    sender: `0x${payer}`,
    domain: 27,
    amount: 2499.74,
    xebraFee: 0.26,
    at: "2026-12-04T08:50:23Z",
  });

  it("is one row with the burn, the mint and the fee, whichever was read first", () => {
    for (const rows of [
      [mint, fee],
      [fee, mint],
    ]) {
      const out = mergeRows(rows, DOMAINS);
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({
        sourceTx: "0xburn",
        deliveryTx: "m1",
        feeTx: "0xfee",
        xebraFee: 0.26,
        amount: 2499.74,
      });
      expect(totalsOf(out).usdcSent).toBe(2499.74);
      // Read again with the same rows: nothing comes back twice.
      expect(mergeRows([...out, fee], DOMAINS)).toHaveLength(1);
    }
  });

  it("joins two equal transfers each to its own mint", () => {
    const later = (t, over) => ({ ...t, ...over });
    const out = mergeRows(
      [
        mint,
        later(mint, {
          id: "stellar-mint:m2",
          sourceTx: "m2",
          deliveryTx: "m2",
          at: "2026-12-04T09:10:11Z",
        }),
        fee,
        later(fee, {
          id: "monad:0xfee2:3",
          sourceTx: "0xburn2",
          feeTx: "0xfee2",
          at: "2026-12-04T09:10:00Z",
        }),
      ],
      DOMAINS,
    );
    expect(out.map((t) => [t.deliveryTx, t.sourceTx])).toEqual([
      ["m2", "0xburn2"],
      ["m1", "0xburn"],
    ]);
  });

  it("does not join another payer's mint", () => {
    expect(mergeRows([{ ...mint, sender: `0x${"1".repeat(40)}` }, fee], DOMAINS)).toHaveLength(2);
  });
});

describe("the fee rule (#297)", () => {
  const ruled = (over) =>
    row({
      proof: "fee-payment",
      sourceTx: "0xburn",
      feeTx: "0xfee",
      xebraFee: 0.26,
      feeRule: "default",
      ...over,
    });

  it("totals Xebra's fees per rule, leaving out rows whose tag names none", () => {
    const totals = totalsOf([
      ruled({ id: "a", xebraFee: 0.26 }),
      ruled({ id: "b", xebraFee: 0.11 }),
      ruled({ id: "c", xebraFee: 2.01, feeRule: "rebalance-capped" }),
      ruled({ id: "d", xebraFee: 0.5, feeRule: undefined }),
    ]);
    expect(totals.byFeeRule).toEqual({
      default: { transfers: 2, xebraFees: 0.37 },
      "rebalance-capped": { transfers: 1, xebraFees: 2.01 },
    });
    expect(totals.xebraFees).toBe(2.88);
  });

  it("keeps the rule when the fee joins a relayed mint into Stellar", () => {
    const payer = "dd".repeat(20);
    const mint = row({
      id: "stellar:m1",
      source: "monad",
      proof: "relayed",
      sourceTx: "m1",
      deliveryTx: "m1",
      sender: `0x000000000000000000000000${payer}`,
      domain: 27,
      amount: 2499.74,
      xebraFee: null,
      at: "2026-12-04T08:50:34Z",
    });
    const fee = ruled({
      id: "monad:0xfee:3",
      source: "monad",
      sender: `0x${payer}`,
      domain: 27,
      amount: 2499.74,
      at: "2026-12-04T08:50:23Z",
    });
    const out = mergeRows([mint, fee], DOMAINS);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ proof: "relayed", feeRule: "default", xebraFee: 0.26 });
  });

  it("keeps the rule a weaker twin named", () => {
    const stronger = row({ id: "x", proof: "fee-in-burn", sourceTx: "0xburn" });
    const out = mergeRows([stronger, ruled({ id: "y" })], DOMAINS);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ proof: "fee-in-burn", feeRule: "default" });
  });
});
