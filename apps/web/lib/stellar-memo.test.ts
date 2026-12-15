import { describe, expect, it } from "vitest";
import { applyMemo, memoOf } from "./stellar-memo";
import { readStellarRecipient } from "./stellar-recipient";

const G = "GDZZZXIMQ3JN3T7KN7I2G5DKOEFPHXKAHVC66GKUV2HZO6D4YC3QRAGJ";

describe("applyMemo", () => {
  it("turns a memo ID into the exchange's M address for the same account", () => {
    const r = applyMemo(G, " 1234567 ");
    expect(r?.ok).toBe(true);
    if (!r?.ok) return;
    expect(r.address.startsWith("M")).toBe(true);
    const read = readStellarRecipient(r.address);
    expect(read).toMatchObject({ account: G, muxed: true, id: "1234567" });
    expect(memoOf(r.address)).toBe("1234567");
  });

  it("takes the largest memo ID there is, and nothing larger", () => {
    const max = applyMemo(G, "18446744073709551615");
    expect(max?.ok && readStellarRecipient(max.address)?.id).toBe("18446744073709551615");
    const over = applyMemo(G, "18446744073709551616");
    expect(over).toEqual({
      ok: false,
      error: "That memo is longer than a memo ID can be. Check it against the exchange.",
    });
  });

  it("refuses a text memo in plain words: it cannot reach the receiver on this route", () => {
    expect(applyMemo(G, "ABC-123")).toEqual({
      ok: false,
      error:
        "This exchange needs a text memo. Xebra can't add text memos yet, so use an exchange deposit address that starts with M, or send to your own wallet first.",
    });
  });

  it("refuses a memo on an address that already carries one", () => {
    const m = applyMemo(G, "42");
    if (!m?.ok) throw new Error("expected an M address");
    expect(applyMemo(m.address, "42")).toEqual({
      ok: false,
      error:
        "This address starts with M, so it already carries the exchange's memo. Leave the memo empty.",
    });
  });

  it("refuses a memo where the route can't carry it, and before an address is in", () => {
    expect(applyMemo(G, "42", { carries: false })).toEqual({
      ok: false,
      error:
        "This route can't carry a memo. Send to your own Stellar wallet first, then on to the exchange.",
    });
    expect(applyMemo("", "42")?.ok).toBe(false);
  });

  it("does nothing without a memo", () => {
    expect(applyMemo(G, "  ")).toBeNull();
    expect(memoOf(G)).toBeNull();
  });
});
