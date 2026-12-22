import { describe, expect, it } from "vitest";
import { nextVisibleCount } from "./my-transfers";

describe("nextVisibleCount", () => {
  it("reveals transfers in steps of 4 without exceeding total", () => {
    expect(nextVisibleCount(4, 10)).toBe(8);
    expect(nextVisibleCount(8, 10)).toBe(10);
    expect(nextVisibleCount(10, 10)).toBe(10);
  });
});
