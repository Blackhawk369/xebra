import { describe, expect, it } from "vitest";
import { parseRecord, recordResultFrom } from "./transfers-record";

const row = (over: Record<string, unknown> = {}) => ({
  id: "stellar:0xab",
  source: "stellar",
  to: "base",
  proof: "contract",
  sourceTx: "7e4b",
  sourceTxUrl: "https://stellar.expert/explorer/public/tx/7e4b",
  at: "2026-11-22T16:40:00Z",
  amount: 1000,
  xebraFee: 0.0455,
  ...over,
});

describe("the transfers record", () => {
  it("keeps valid rows, newest first, and totals them", () => {
    const r = parseRecord({
      updatedAt: "2026-11-22T17:00:00Z",
      transfers: [
        row(),
        row({
          id: "base:0x1",
          source: "base",
          to: null,
          proof: "fee-payment",
          tagged: true,
          feeRule: "default",
          amount: null,
          at: "2026-11-22T18:00:00Z",
          xebraFee: 0.0125,
        }),
      ],
    });
    expect(r?.transfers.map((t) => t.id)).toEqual(["base:0x1", "stellar:0xab"]);
    expect(r?.totals).toEqual({
      transfers: 2,
      usdcSent: 1000,
      xebraFees: 0.058,
      byCoin: { USDC: { transfers: 2, sent: 1000, xebraFees: 0.058 } },
      chains: 2,
      routes: 1,
    });
    expect(r?.transfers[0]?.tagged).toBe(true);
    expect(r?.transfers[0]?.feeRule).toBe("default");
    expect(r?.transfers[1]).not.toHaveProperty("feeRule");
    expect(r?.coverage).toEqual({});
  });

  it("keeps who sent each transfer, when the chain says it", () => {
    const r = parseRecord({
      updatedAt: "2026-11-22T17:00:00Z",
      transfers: [
        row({ sender: "GDBQB44AZPCVT2I6B7GFQJU3UYTHVI2SEVXAXRIOXBLTURSNSQPAY6GK" }),
        row({ id: "stellar:0xcd", sender: 7 }),
      ],
    });
    expect(r?.transfers.find((t) => t.id === "stellar:0xab")?.sender).toBe(
      "GDBQB44AZPCVT2I6B7GFQJU3UYTHVI2SEVXAXRIOXBLTURSNSQPAY6GK",
    );
    expect(r?.transfers.find((t) => t.id === "stellar:0xcd")?.sender).toBeUndefined();
  });

  it("keeps where a source's record starts, and drops a date it cannot read", () => {
    const r = parseRecord({
      updatedAt: "2026-11-22T17:00:00Z",
      coverage: { stellar: "2026-11-15T20:12:47.000Z", arc: "soon" },
      transfers: [],
    });
    expect(r?.coverage).toEqual({ stellar: "2026-11-15T20:12:47.000Z" });
  });

  it("drops rows it cannot show truthfully", () => {
    const r = parseRecord({
      updatedAt: "2026-11-22T17:00:00Z",
      transfers: [
        row({ id: "a", sourceTxUrl: "javascript:alert(1)" }),
        row({ id: "b", proof: "trust-me" }),
        row({ id: "c", at: "yesterday" }),
        row({ id: "d", sourceTx: "" }),
        "nonsense",
        row({ id: "ok" }),
      ],
    });
    expect(r?.transfers.map((t) => t.id)).toEqual(["ok"]);
  });

  it("keeps relayed and listed rows with their mint link, and counts chains and routes", () => {
    const r = parseRecord({
      updatedAt: "2026-11-26T17:00:00Z",
      transfers: [
        row(),
        row({
          id: "sui:8ErR",
          source: "sui",
          to: "stellar",
          proof: "relayed",
          sourceTx: "8ErR",
          sourceTxUrl: "https://suiscan.xyz/mainnet/tx/8ErR",
          deliveryTx: "9d76",
          deliveryTxUrl: "https://stellar.expert/explorer/public/tx/9d76",
          amount: 30,
          xebraFee: null,
        }),
        row({
          id: "sui:F7qi",
          source: "sui",
          to: "monad",
          proof: "listed",
          sourceTx: "F7qi",
          sourceTxUrl: "https://suiscan.xyz/mainnet/tx/F7qi",
          deliveryTx: "0xc0",
          deliveryTxUrl: "javascript:alert(1)",
          amount: 5,
          xebraFee: null,
        }),
      ],
    });
    expect(r?.transfers.map((t) => t.proof).sort()).toEqual(["contract", "listed", "relayed"]);
    expect(r?.transfers.find((t) => t.id === "sui:8ErR")?.deliveryTxUrl).toBe(
      "https://stellar.expert/explorer/public/tx/9d76",
    );
    // An unsafe mint link is dropped; the row stays.
    expect(r?.transfers.find((t) => t.id === "sui:F7qi")?.deliveryTx).toBeUndefined();
    // stellar, base, sui, monad; stellar>base, sui>stellar, sui>monad.
    expect(r?.totals).toMatchObject({ transfers: 3, usdcSent: 1035, chains: 4, routes: 3 });
  });

  it("compares each contract's own count with the contract rows it shows", () => {
    const r = parseRecord({
      updatedAt: "2026-11-26T17:00:00Z",
      contracts: { stellar: { counted: 21, listed: 99 }, arc: { counted: "x" } },
      transfers: [row()],
    });
    expect(r?.contracts).toEqual({ stellar: { counted: 21, listed: 1 } });
  });

  it("refuses a file that is not a record", () => {
    expect(parseRecord(null)).toBeNull();
    expect(parseRecord({ transfers: [] })).toBeNull();
    expect(parseRecord({ updatedAt: "x", transfers: "no" })).toBeNull();
  });

  it("says unavailable when nothing answered, malformed when what answered is not a record", () => {
    expect(recordResultFrom(null)).toEqual({ ok: false, reason: "unavailable" });
    expect(recordResultFrom(undefined)).toEqual({ ok: false, reason: "unavailable" });
    expect(recordResultFrom({ hello: 1 })).toEqual({ ok: false, reason: "malformed" });
    const ok = recordResultFrom({ updatedAt: "2026-11-22T17:00:00Z", transfers: [row()] });
    expect(ok.ok).toBe(true);
  });
});

describe("a LayerZero row", () => {
  const raw = (rows: unknown[]) => ({ updatedAt: "2026-12-22T00:00:00Z", transfers: rows });
  const row = (over: Record<string, unknown>) => ({
    id: "x",
    source: "arbitrum",
    to: "stellar",
    proof: "layerzero",
    sourceTx: "0xabc",
    sourceTxUrl: "https://arbiscan.io/tx/0xabc",
    at: "2026-12-22T00:00:00Z",
    amount: 50,
    xebraFee: 0.015,
    circleFee: null,
    ...over,
  });

  it("keeps its coin, and a row without one is USDC", () => {
    const rec = parseRecord(
      raw([row({ id: "a", coin: "USDT0" }), row({ id: "b", proof: "contract", coin: undefined })]),
    );
    expect(rec?.transfers.map((t) => [t.id, t.coin]).sort()).toEqual([
      ["a", "USDT0"],
      ["b", "USDC"],
    ]);
  });

  it("never adds its amount to the USDC totals", () => {
    const rec = parseRecord(
      raw([
        row({ id: "a", coin: "USDT0", amount: 50, xebraFee: 0.015 }),
        row({ id: "b", proof: "contract", amount: 100, xebraFee: 0.02 }),
      ]),
    );
    expect(rec?.totals.usdcSent).toBe(100);
    expect(rec?.totals.xebraFees).toBe(0.02);
    expect(rec?.totals.byCoin).toEqual({
      USDT0: { transfers: 1, sent: 50, xebraFees: 0.015 },
      USDC: { transfers: 1, sent: 100, xebraFees: 0.02 },
    });
  });

  it("drops a row whose coin is not a plain ticker, rather than showing it or reading it as USDC", () => {
    const rec = parseRecord(
      raw([
        row({ id: "a", coin: "<script>" }),
        row({ id: "b", coin: "USD Coin!" }),
        row({ id: "c" }),
      ]),
    );
    expect(rec?.transfers.map((t) => t.id)).toEqual(["c"]);
    expect(rec?.totals.usdcSent).toBe(50);
  });
});
