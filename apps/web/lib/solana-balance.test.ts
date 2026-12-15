import { describe, expect, it } from "vitest";
import { tokenAccountAmount } from "./solana-balance";

/** An SPL token account: mint (32), owner (32), amount (u64, little-endian), then the rest. */
function account(amount: bigint, length = 165): Uint8Array {
  const data = new Uint8Array(length);
  new DataView(data.buffer).setBigUint64(64, amount, true);
  return data;
}

describe("tokenAccountAmount", () => {
  it("reads the amount an SPL token account holds", () => {
    expect(tokenAccountAmount(account(132_400_000n))).toBe(132_400_000n);
    expect(tokenAccountAmount(account(0n))).toBe(0n);
    expect(tokenAccountAmount(account(18_446_744_073_709_551_615n))).toBe(
      18_446_744_073_709_551_615n,
    );
  });

  it("refuses data too short to be a token account", () => {
    expect(tokenAccountAmount(new Uint8Array(40))).toBeNull();
  });
});
