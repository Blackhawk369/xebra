import { describe, expect, it } from "vitest";
import {
  MAX_MINE,
  type MyTransfer,
  addSent,
  markArrived,
  mineFor,
  parseMine,
  sentAgo,
} from "./my-transfers";

const EVM_SENDER = "0xAbCdEf0000000000000000000000000000000001";
const STELLAR_SENDER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

const row = (over: Partial<MyTransfer> = {}): MyTransfer => ({
  tx: "0xaaa1",
  from: "base",
  to: "stellar",
  sender: EVM_SENDER,
  receiver: STELLAR_SENDER,
  amount: "24.98",
  at: 1_000,
  arrived: false,
  href: "/claim?tx=0xaaa1&src=6",
  ...over,
});

describe("addSent", () => {
  it("puts the newest first and never lists one transaction twice", () => {
    let list = addSent([], row({ tx: "0xaaa1", at: 1 }));
    list = addSent(list, row({ tx: "0xbbb2", at: 2 }));
    list = addSent(list, row({ tx: "0xAAA1", at: 3 }));
    expect(list.map((t) => t.tx)).toEqual(["0xbbb2", "0xaaa1"]);
  });

  it("keeps at most the cap", () => {
    let list: MyTransfer[] = [];
    for (let i = 0; i < MAX_MINE + 5; i++) list = addSent(list, row({ tx: `0x${i}`, at: i }));
    expect(list).toHaveLength(MAX_MINE);
    expect(list[0]?.tx).toBe(`0x${MAX_MINE + 4}`);
  });
});

describe("markArrived", () => {
  it("marks the one transfer, whatever the case of its hash", () => {
    const list = markArrived([row({ tx: "0xaaa1" }), row({ tx: "0xbbb2" })], "0xAAA1");
    expect(list.map((t) => t.arrived)).toEqual([true, false]);
  });
});

describe("mineFor", () => {
  it("shows only what the connected wallets sent", () => {
    const list = [
      row({ tx: "1", sender: EVM_SENDER }),
      row({ tx: "2", sender: STELLAR_SENDER }),
      row({ tx: "3", sender: "0x9999999999999999999999999999999999999999" }),
    ];
    expect(mineFor(list, [EVM_SENDER.toLowerCase()], 5).map((t) => t.tx)).toEqual(["1"]);
    expect(mineFor(list, [STELLAR_SENDER, EVM_SENDER], 5).map((t) => t.tx)).toEqual(["1", "2"]);
    expect(mineFor(list, [], 5)).toEqual([]);
  });
});

describe("parseMine", () => {
  it("round-trips and drops rows it cannot show truthfully", () => {
    const good = row();
    const raw = JSON.stringify([
      good,
      { ...good, tx: "" },
      { ...good, tx: "0xccc3", href: "javascript:alert(1)" },
      { ...good, tx: "0xddd4", at: "yesterday" },
      null,
    ]);
    expect(parseMine(raw)).toEqual([good]);
    expect(parseMine("{nope")).toEqual([]);
    expect(parseMine(null)).toEqual([]);
  });
});

describe("sentAgo", () => {
  const now = Date.UTC(2026, 11, 14, 12, 0);
  it("reads like a person would say it", () => {
    expect(sentAgo(now - 20_000, now)).toBe("Just now");
    expect(sentAgo(now - 3 * 60_000, now)).toBe("3 min ago");
    expect(sentAgo(now - 3 * 3_600_000, now)).toBe("3 h ago");
    expect(sentAgo(now - 30 * 3_600_000, now)).toBe("Yesterday");
    expect(sentAgo(Date.UTC(2026, 11, 8, 12, 0), now)).toBe("8 Dec");
  });
});
