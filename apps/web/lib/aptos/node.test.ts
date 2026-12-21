import { afterEach, describe, expect, it, vi } from "vitest";
import {
  aptosEnvelope,
  aptosGasPrice,
  aptosSequenceNumber,
  aptosUsdcBalance,
  describeVmStatus,
  maxGasFor,
} from "./node";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("maxGasFor", () => {
  it("enforces the 2,000 gas floor and doubles usage above it", () => {
    expect(maxGasFor(0n)).toBe(2_000n);
    expect(maxGasFor(999n)).toBe(2_000n);
    expect(maxGasFor(1_000n)).toBe(2_000n);
    expect(maxGasFor(1_001n)).toBe(2_002n);
    expect(maxGasFor(5_000n)).toBe(10_000n);
  });
});

describe("describeVmStatus", () => {
  it.each([
    ["INSUFFICIENT_BALANCE_FOR_TRANSACTION_FEE", "enough APT"],
    ["Move abort: EINSUFFICIENT_BALANCE", "enough USDC"],
    ["EFEE_EXCEEDS_MAX_FEE", "Circle's fee does not fit"],
    ["EINSUFFICIENT_MAX_FEE", "Circle's fee does not fit"],
    ["EINVALID_MAX_FEE", "Circle's fee does not fit"],
    ["EPAUSED", "paused CCTP on Aptos"],
    ["EDENYLISTED", "cannot send USDC"],
    ["EBURN_AMOUNT_EXCEEDS_MAX", "per-burn limit"],
    ["UNKNOWN_MOVE_ABORT", "Aptos would reject the burn"],
  ])("maps %s to a plain description", (vm, expected) => {
    expect(describeVmStatus(vm)).toContain(expected);
  });
});

describe("Aptos node fetch reads", () => {
  it("reads USDC balance and throws on non-200 or malformed body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(["12500000"]), { status: 200 })),
    );
    expect(await aptosUsdcBalance("0x1")).toBe(12_500_000n);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("err", { status: 503 })),
    );
    await expect(aptosUsdcBalance("0x1")).rejects.toThrow("503");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(["not-a-num"]), { status: 200 })),
    );
    await expect(aptosUsdcBalance("0x1")).rejects.toThrow("unexpected balance");
  });

  it("reads sequence number, returning null on 404", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ sequence_number: "42" }), { status: 200 })),
    );
    expect(await aptosSequenceNumber("0x1")).toBe(42n);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 404 })),
    );
    expect(await aptosSequenceNumber("0x1")).toBeNull();
  });

  it("reads gas price and builds an envelope with 10-minute expiry", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ gas_estimate: 100 }), { status: 200 })),
    );
    expect(await aptosGasPrice()).toBe(100n);
    const env = await aptosEnvelope("0xabc", 7n, 1_700_000_000_000);
    expect(env.gasUnitPrice).toBe(100n);
    expect(env.sequenceNumber).toBe(7n);
    expect(env.expirationTimestampSecs).toBe(1_700_000_600n);
  });
});
