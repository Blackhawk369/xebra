import { describe, expect, it } from "vitest";
import { friendlyAmountError } from "./amount-error";

describe("friendlyAmountError", () => {
  it("explains non-numeric or comma inputs in plain words", () => {
    expect(friendlyAmountError("12,5", 7)).toBe("Type the amount in numbers, like 25 or 25.50.");
    expect(friendlyAmountError("abc", 6)).toBe("Type the amount in numbers, like 25 or 25.50.");
    expect(friendlyAmountError("1.2.3", 6)).toBe("Type the amount in numbers, like 25 or 25.50.");
  });

  it("reports the decimal place limit when too many decimal places are typed", () => {
    expect(friendlyAmountError("1.1234567", 6)).toBe("USDC has at most 6 decimal places.");
    expect(friendlyAmountError("1.12345678", 7)).toBe("USDC has at most 7 decimal places.");
  });
});
