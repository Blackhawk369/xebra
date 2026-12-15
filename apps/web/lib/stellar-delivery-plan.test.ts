import { describe, expect, it } from "vitest";
import { minOut, offerOnStellar, settleArrival } from "./stellar-delivery-plan";

const holds = (...codes: string[]) => Object.fromEntries(codes.map((c) => [c, true]));

describe("offerOnStellar: what the They-get list may show", () => {
  it("never offers XLM while no swap leg is live", () => {
    expect(offerOnStellar("XLM", { holds: holds("USDC", "XLM"), swapLive: false })).toEqual({
      offer: false,
      reason: "no-swap",
    });
  });

  it("never offers XLM to an account that cannot also take USDC: a failed swap would have nothing to fall back to", () => {
    expect(offerOnStellar("XLM", { holds: holds("XLM"), swapLive: true })).toEqual({
      offer: false,
      reason: "no-fallback",
    });
  });

  it("never offers a swapped token the receiver cannot hold", () => {
    expect(offerOnStellar("EURC", { holds: holds("USDC"), swapLive: true })).toEqual({
      offer: false,
      reason: "cannot-hold",
    });
  });

  it("offers XLM only with a live swap and a USDC trustline to fall back on", () => {
    expect(offerOnStellar("XLM", { holds: holds("USDC", "XLM"), swapLive: true })).toEqual({
      offer: true,
      fallback: "USDC",
    });
  });

  it("offers USDC to an account that holds it, with no swap and no fallback", () => {
    expect(offerOnStellar("USDC", { holds: holds("USDC"), swapLive: false })).toEqual({
      offer: true,
      fallback: null,
    });
    expect(offerOnStellar("USDC", { holds: {}, swapLive: false })).toEqual({
      offer: false,
      reason: "cannot-hold",
    });
  });
});

describe("minOut", () => {
  it("takes the slippage off the quote and rounds down", () => {
    expect(minOut(80_690_000n, 50)).toBe(80_286_550n);
    expect(minOut(999n, 100)).toBe(989n);
  });

  it("refuses a slippage that would let the swap pay nothing", () => {
    expect(() => minOut(1_000n, 10_000)).toThrow();
    expect(() => minOut(1_000n, -1)).toThrow();
  });
});

describe("settleArrival: what happens when the money lands", () => {
  it("a swap that cannot reach its minimum delivers USDC when the receiver holds USDC", () => {
    expect(settleArrival({ swapOut: 70n, minOut: 80n, holdsUsdc: true })).toBe("deliver-usdc");
  });

  it("a swap that cannot fill at all delivers USDC when the receiver holds USDC", () => {
    expect(settleArrival({ swapOut: null, minOut: 80n, holdsUsdc: true })).toBe("deliver-usdc");
  });

  it("with no USDC fallback, the arrival reverts and the mint stays unminted and retryable: nobody holds it", () => {
    expect(settleArrival({ swapOut: 70n, minOut: 80n, holdsUsdc: false })).toBe("revert-retry");
    expect(settleArrival({ swapOut: null, minOut: 80n, holdsUsdc: false })).toBe("revert-retry");
  });

  it("a swap at or above its minimum delivers the swapped token", () => {
    expect(settleArrival({ swapOut: 80n, minOut: 80n, holdsUsdc: false })).toBe("deliver-swapped");
  });
});
