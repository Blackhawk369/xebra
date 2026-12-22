import { describe, expect, it } from "vitest";
import type { RecordedTransfer } from "../../lib/transfers-record";
import { receiptFigures } from "./receipt";

const row = (arrival?: RecordedTransfer["arrival"]): RecordedTransfer => ({
  id: "a",
  coin: "USDC",
  source: "arc",
  to: "stellar",
  proof: "relayed",
  sourceTx: "a",
  sourceTxUrl: "https://example.org/a",
  at: "2026-12-21T00:00:00Z",
  amount: 2,
  xebraFee: 0.0102,
  circleFee: 0,
  ...(arrival ? { arrival } : {}),
});

describe("what a receipt says about an arrival", () => {
  it("gives the vault's shares in whole units when it deposited", () => {
    expect(receiptFigures(row({ outcome: "deposited", shares: "19898000" })).arrival).toBe(
      "Added to their savings (1.9898 shares)",
    );
  });

  it.each(["delivered", "fallback"] as const)("says USDC arrived when %s", (outcome) => {
    expect(receiptFigures(row({ outcome, shares: null })).arrival).toBe("Arrived as USDC");
  });

  it("says nothing when the record has no arrival", () => {
    expect(receiptFigures(row()).arrival).toBeNull();
  });
});
