import { describe, expect, it } from "vitest";
import { takeEcho } from "./use-route-sync";

describe("takeEcho", () => {
  it("knows the page handing back what the form reported", () => {
    const pending = ["stellar"];
    expect(takeEcho(pending, "stellar")).toBe(true);
    expect(pending).toEqual([]);
  });

  it("skips a stale echo the form has since moved past (a link's chain after the default)", () => {
    // The form reported its default, then the link's chain, before either came back.
    const pending = ["stellar", "arbitrum"];
    expect(takeEcho(pending, "stellar")).toBe(true);
    expect(pending).toEqual(["arbitrum"]);
    expect(takeEcho(pending, "arbitrum")).toBe(true);
    expect(pending).toEqual([]);
  });

  it("drops reports the page skipped when only the newest came back", () => {
    const pending = ["stellar", "arbitrum"];
    expect(takeEcho(pending, "arbitrum")).toBe(true);
    expect(pending).toEqual([]);
  });

  it("treats anything else as a pick on the To tile", () => {
    const pending = ["stellar"];
    expect(takeEcho(pending, "base")).toBe(false);
    expect(pending).toEqual(["stellar"]);
    expect(takeEcho([], "base")).toBe(false);
  });
});
