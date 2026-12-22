import { describe, expect, it } from "vitest";
import type { RecordResult } from "../../lib/transfers-record";
import { resolveHashLookup } from "./hash-lookup";

const SAMPLE_RECORD: RecordResult = {
  ok: true,
  record: {
    updatedAt: "2026-12-17T00:00:00Z",
    coverage: {},
    contracts: {},
    totals: {
      transfers: 1,
      usdcSent: 10,
      xebraFees: 0.01,
      byCoin: { USDC: { transfers: 1, sent: 10, xebraFees: 0.01 } },
      chains: 2,
      routes: 1,
    },
    transfers: [
      {
        id: "base:0xabc123",
        coin: "USDC",
        source: "base",
        to: "stellar",
        proof: "contract",
        sourceTx: "0xabc123",
        sourceTxUrl: "https://basescan.org/tx/0xabc123",
        deliveryTx: "def456",
        deliveryTxUrl: "https://stellar.expert/explorer/public/tx/def456",
        at: "2026-12-17T00:00:00Z",
        sender: "0x1",
        amount: 10,
        xebraFee: 0.01,
        circleFee: 0.02,
      },
    ],
  },
};

describe("resolveHashLookup", () => {
  it("returns empty when no hash is provided", () => {
    expect(resolveHashLookup(SAMPLE_RECORD, undefined)).toEqual({ kind: "empty" });
    expect(resolveHashLookup(SAMPLE_RECORD, "   ")).toEqual({ kind: "empty" });
  });

  it("resolves a matching hash to its receipt href", () => {
    const out = resolveHashLookup(SAMPLE_RECORD, "0xabc123");
    expect(out.kind).toBe("found");
    if (out.kind === "found") expect(out.href).toContain("0xabc123");
  });

  it("returns missing with a prefilled /claim link when hash is not in the record", () => {
    const out = resolveHashLookup(SAMPLE_RECORD, "0xnotfound");
    expect(out).toEqual({
      kind: "missing",
      query: "0xnotfound",
      claimHref: "/claim?tx=0xnotfound",
    });
  });
});
