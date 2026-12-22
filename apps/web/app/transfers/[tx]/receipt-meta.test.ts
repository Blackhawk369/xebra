import { describe, expect, it } from "vitest";
import { receiptMetadataFrom } from "./receipt-meta";

describe("receiptMetadataFrom", () => {
  it("generates a per-transfer title and OG image URL while keeping robots noindex", () => {
    const meta = receiptMetadataFrom(
      { source: "base", to: "stellar", sourceTx: "0xabc123" },
      { sent: "25.00 USDC", date: "Dec 17, 2026" },
    );
    expect(meta.title).toBe("25.00 USDC, Base to Stellar");
    expect(meta.robots).toEqual({ index: false, follow: false });
    expect(JSON.stringify(meta.openGraph)).toContain("/og/transfers/0xabc123");
  });

  it("falls back to generic Transfer receipt when record is missing", () => {
    const meta = receiptMetadataFrom(null);
    expect(meta.title).toBe("Transfer receipt");
    expect(meta.robots).toEqual({ index: false, follow: false });
  });
});
