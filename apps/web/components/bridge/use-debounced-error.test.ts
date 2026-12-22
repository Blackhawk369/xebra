// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AMOUNT_ERROR_DELAY_MS, useDebouncedAmountError } from "./use-debounced-error";

const TOO_SMALL = "The smallest transfer is about 2 USDC.";

const start = (value: string, error: string | null, immediate = false) =>
  renderHook((p) => useDebouncedAmountError(p.value, p.error, p.immediate), {
    initialProps: { value, error, immediate },
  });

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useDebouncedAmountError", () => {
  it("shows a format error at once", () => {
    const { result } = start("a", "Type the amount in numbers.", true);
    expect(result.current.shown).toBe("Type the amount in numbers.");
  });

  it("waits for a pause before showing a value error", () => {
    const { result } = start("1", TOO_SMALL);
    expect(result.current.shown).toBeNull();
    act(() => vi.advanceTimersByTime(AMOUNT_ERROR_DELAY_MS));
    expect(result.current.shown).toBe(TOO_SMALL);
  });

  it("goes quiet again when typing resumes", () => {
    const { result, rerender } = start("1", TOO_SMALL);
    act(() => vi.advanceTimersByTime(AMOUNT_ERROR_DELAY_MS));
    rerender({ value: "1.", error: TOO_SMALL, immediate: false });
    expect(result.current.shown).toBeNull();
  });

  it("shows it on blur, and not for the next value typed", () => {
    const { result, rerender } = start("1", TOO_SMALL);
    act(() => result.current.onBlur());
    expect(result.current.shown).toBe(TOO_SMALL);
    rerender({ value: "1.5", error: TOO_SMALL, immediate: false });
    expect(result.current.shown).toBeNull();
  });
});
