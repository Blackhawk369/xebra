import { describe, expect, it } from "vitest";
import { addressGroups, latestTransfers, shortFigure, splitFigure } from "./send-format";

describe("splitFigure", () => {
  it("keeps two decimals large and the rest small", () => {
    expect(splitFigure("24.9875")).toEqual({ whole: "24", head: "98", tail: "75" });
  });
  it("pads a short fraction and drops trailing zeros from the tail", () => {
    expect(splitFigure("25")).toEqual({ whole: "25", head: "00", tail: "" });
    expect(splitFigure("3.5")).toEqual({ whole: "3", head: "50", tail: "" });
    expect(splitFigure("1.234000")).toEqual({ whole: "1", head: "23", tail: "4" });
  });
  it("does not split a placeholder", () => {
    expect(splitFigure("—")).toBeNull();
    expect(splitFigure("")).toBeNull();
  });
});

describe("addressGroups", () => {
  it("groups in fours with a short last group", () => {
    expect(addressGroups("GABCDEFGHIJ")).toEqual(["GABC", "DEFG", "HIJ"]);
  });
  it("ignores spaces a person pasted", () => {
    expect(addressGroups(" GABC DEFG ")).toEqual(["GABC", "DEFG"]);
  });
  it("returns nothing for an empty field", () => {
    expect(addressGroups("")).toEqual([]);
  });
});

describe("latestTransfers", () => {
  const row = (id: string, at: string) => ({ id, at });
  it("puts the newest first and keeps only n", () => {
    const rows = [
      row("a", "2026-12-11T10:00:00Z"),
      row("b", "2026-12-13T10:00:00Z"),
      row("c", "2026-12-12T10:00:00Z"),
    ];
    expect(latestTransfers(rows, 2).map((r) => r.id)).toEqual(["b", "c"]);
  });
  it("does not change the list it was given", () => {
    const rows = [row("a", "2026-12-11T10:00:00Z"), row("b", "2026-12-13T10:00:00Z")];
    latestTransfers(rows, 1);
    expect(rows.map((r) => r.id)).toEqual(["a", "b"]);
  });
});

describe("shortFigure", () => {
  it("shows two decimals, rounded down so it never promises more than arrives", () => {
    expect(shortFigure("24.921096")).toBe("24.92");
    expect(shortFigure("24.9999")).toBe("24.99");
    expect(shortFigure("25")).toBe("25.00");
  });
  it("leaves placeholders alone", () => {
    expect(shortFigure("—")).toBe("—");
    expect(shortFigure("…")).toBe("…");
  });
});
