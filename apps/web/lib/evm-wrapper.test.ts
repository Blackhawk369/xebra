import { describe, expect, it } from "vitest";
import { type WrapperState, parseWrapperState, termsFor } from "./evm-wrapper";

const NORMAL_STATE: WrapperState = {
  address: "0x11b30470DAE40B2Fc27b7AA90dc58e6B4fE9f4c3",
  paused: false,
  params: {
    feeBps: 1,
    minFee: "10000",
    minTransfer: "1000000",
    maxTransfer: "100000000",
    maxFastFeeBps: 5,
  },
  domains: [
    {
      domain: 6,
      evmStyle: true,
      maxForwardFee: "500000",
      accountCreation: false,
      maxForwardFeeNewAccount: "0",
    },
    {
      domain: 5,
      evmStyle: false,
      maxForwardFee: "500000",
      accountCreation: true,
      maxForwardFeeNewAccount: "1000000",
    },
  ],
};

describe("evm-wrapper", () => {
  it("parses a normal wrapper state and narrows terms for a listed destination", () => {
    const settings = parseWrapperState(NORMAL_STATE);
    expect(settings.paused).toBe(false);
    expect(settings.feeBps).toBe(1);
    expect(settings.minFee).toBe(10_000n);
    expect(settings.minTransfer).toBe(1_000_000n);
    expect(settings.maxTransfer).toBe(100_000_000n);

    const solana = termsFor(settings, 5);
    expect(solana.paused).toBe(false);
    expect(solana.domain).toEqual({
      maxForwardFee: 500_000n,
      accountCreation: true,
      maxForwardFeeNewAccount: 1_000_000n,
    });
  });

  it("preserves paused=true on a paused wrapper", () => {
    const settings = parseWrapperState({ ...NORMAL_STATE, paused: true });
    expect(termsFor(settings, 6).paused).toBe(true);
  });

  it("returns domain: null when the destination is not listed", () => {
    const settings = parseWrapperState(NORMAL_STATE);
    expect(termsFor(settings, 999).domain).toBeNull();
  });

  it("parses string amounts beyond Number.MAX_SAFE_INTEGER exactly as bigint", () => {
    const exact = "900719925474099312345";
    const settings = parseWrapperState({
      ...NORMAL_STATE,
      params: { ...NORMAL_STATE.params, maxTransfer: exact },
    });
    expect(settings.maxTransfer).toBe(900719925474099312345n);
    expect(settings.maxTransfer.toString()).toBe(exact);
  });
});
