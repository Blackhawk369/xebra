import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FLASH_MS, createFlash } from "./use-flash";

describe("createFlash", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const setup = (ms?: number) => {
    const seen: Array<string | null> = [];
    const flash = createFlash<string>((v) => seen.push(v), ms);
    return { seen, flash };
  };

  it("shows the value at once and takes it away after two seconds", () => {
    expect(FLASH_MS).toBe(2000);
    const { seen, flash } = setup();
    flash.show("Copied");
    expect(seen).toEqual(["Copied"]);
    vi.advanceTimersByTime(1999);
    expect(seen).toEqual(["Copied"]);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual(["Copied", null]);
  });

  it("lets a second press restart the clock instead of being cut short by the first", () => {
    const { seen, flash } = setup();
    flash.show("Copied");
    vi.advanceTimersByTime(1500);
    flash.show("Copied");
    vi.advanceTimersByTime(1500); // 3 s after the first press, 1.5 s after the second
    expect(seen).toEqual(["Copied", "Copied"]);
    vi.advanceTimersByTime(500);
    expect(seen).toEqual(["Copied", "Copied", null]);
  });

  it("replaces the value when the outcome changes, and times only the latest", () => {
    const { seen, flash } = setup();
    flash.show("Could not copy");
    vi.advanceTimersByTime(1000);
    flash.show("Copied");
    vi.advanceTimersByTime(1999);
    expect(seen).toEqual(["Could not copy", "Copied"]);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual(["Could not copy", "Copied", null]);
  });

  it("leaves no timer running once cleared, so nothing fires after the screen is gone", () => {
    const { seen, flash } = setup();
    flash.show("Copied");
    expect(vi.getTimerCount()).toBe(1);
    flash.clear();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(10_000);
    expect(seen).toEqual(["Copied"]);
  });

  it("is safe to clear when nothing is showing, and more than once", () => {
    const { seen, flash } = setup();
    flash.clear();
    flash.show("Copied");
    vi.advanceTimersByTime(FLASH_MS);
    flash.clear();
    flash.clear();
    expect(seen).toEqual(["Copied", null]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("still works after a clear (a dev-mode remount clears once and carries on)", () => {
    const { seen, flash } = setup();
    flash.clear();
    flash.show("Copied");
    vi.advanceTimersByTime(FLASH_MS);
    expect(seen).toEqual(["Copied", null]);
  });

  it("takes its length from the caller", () => {
    const { seen, flash } = setup(500);
    flash.show("Copied");
    vi.advanceTimersByTime(499);
    expect(seen).toEqual(["Copied"]);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual(["Copied", null]);
  });
});
