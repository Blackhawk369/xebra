import { describe, expect, it } from "vitest";
import { parseRecord } from "../../lib/transfers-record";
import { findTransfer, receiptFigures, receiptHref, sourceDomainOf, stampFor } from "./receipt";

const STELLAR_TX = "8cef7a8ecd4511f8261f609c705e412a6533108f6928f470e3e62e8e7cbbc641";
const EVM_TX = `0x${"ab".repeat(32)}`;

const record = parseRecord({
  updatedAt: "2026-12-14T10:00:00Z",
  transfers: [
    {
      id: "stellar:0x1",
      source: "stellar",
      to: "solana",
      proof: "contract",
      sourceTx: STELLAR_TX,
      sourceTxUrl: `https://stellar.expert/explorer/public/tx/${STELLAR_TX}`,
      at: "2026-12-13T21:54:54.000Z",
      amount: 24,
      xebraFee: 0.0024,
      circleFee: 0.085457,
    },
    {
      id: "monad:0x2",
      source: "monad",
      to: "stellar",
      proof: "relayed",
      sourceTx: EVM_TX,
      sourceTxUrl: `https://monadscan.com/tx/${EVM_TX}`,
      deliveryTx: "96fc",
      deliveryTxUrl: "https://stellar.expert/explorer/public/tx/96fc",
      at: "2026-12-04T08:50:23.000Z",
      amount: 2500,
      xebraFee: null,
      circleFee: null,
    },
  ],
});
if (!record) throw new Error("fixture did not parse");

const byId = (id: string) => {
  const t = record.transfers.find((r) => r.id === id);
  if (!t) throw new Error(`no fixture row ${id}`);
  return t;
};

describe("receiptHref and findTransfer", () => {
  it("names a receipt by its source transaction, which the record keeps unique", () => {
    expect(receiptHref(byId("stellar:0x1"))).toBe(`/transfers/${STELLAR_TX}`);
    expect(findTransfer(record, STELLAR_TX)?.id).toBe("stellar:0x1");
  });
  it("finds a hex hash whatever its case, as people paste it", () => {
    expect(findTransfer(record, EVM_TX.toUpperCase().replace("0X", "0x"))?.id).toBe("monad:0x2");
  });
  it("finds nothing for an unknown or empty id", () => {
    expect(findTransfer(record, "nope")).toBeNull();
    expect(findTransfer(record, "")).toBeNull();
  });
});

describe("receiptFigures", () => {
  it("adds only the fees the record has, and the date in UTC", () => {
    const f = receiptFigures(byId("stellar:0x1"));
    expect(f.sent).toBe("24.00 USDC");
    expect(f.fees).toBe("0.087857 USDC");
    expect(f.date).toBe("13 Dec 2026");
  });
  it("leaves fees out when the record has none, rather than showing zero", () => {
    const f = receiptFigures(byId("monad:0x2"));
    expect(f.fees).toBeNull();
    expect(f.sent).toBe("2,500.00 USDC");
  });
  it("leaves the amount out when the chain did not say it", () => {
    const t = { ...byId("stellar:0x1"), amount: null };
    expect(receiptFigures(t).sent).toBeNull();
  });
});

describe("sourceDomainOf", () => {
  it("knows the CCTP domain the status check needs", () => {
    expect(sourceDomainOf("stellar")).toBeUndefined();
    expect(sourceDomainOf("sui")).toBe(8);
    expect(sourceDomainOf("solana")).toBe(5);
    expect(sourceDomainOf("aptos")).toBe(9);
    expect(sourceDomainOf("base")).toBe(6);
  });
  it("returns null for a source Circle cannot be asked about", () => {
    expect(sourceDomainOf("hyperliquid")).toBeNull();
  });
});

describe("stampFor", () => {
  it("says Arrived only when the delivery is known", () => {
    expect(stampFor({ recorded: true })).toBe("arrived");
    expect(stampFor({ recorded: false, state: "delivered" })).toBe("arrived");
  });
  it("is on the way while Circle has not finished", () => {
    expect(stampFor({ recorded: false, state: "waiting" })).toBe("moving");
    expect(stampFor({ recorded: false, state: "forwarding" })).toBe("moving");
  });
  it("needs finishing only when Circle says its delivery failed", () => {
    expect(stampFor({ recorded: false, state: "failed" })).toBe("finish");
  });
  it("does not claim a signed, unforwarded transfer is stuck: a relayer may have delivered it", () => {
    expect(stampFor({ recorded: false, state: "claimable" })).toBe("signed");
  });
  it("claims nothing when Circle could not be asked", () => {
    expect(stampFor({ recorded: false, state: null })).toBe("unknown");
  });
});
