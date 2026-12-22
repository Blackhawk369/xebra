import { beforeEach, describe, expect, it, vi } from "vitest";
import { UNNOTICED_AFTER_MS, depositUnnoticed, quoteExpired } from "./deposit";

const { getTransfer, status, submitDeposit } = vi.hoisted(() => ({
  getTransfer: vi.fn(),
  status: vi.fn(),
  submitDeposit: vi.fn(),
}));

vi.mock("@xebra/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@xebra/sdk")>();
  return { ...actual, createXebraClient: () => ({ getTransfer }) };
});
vi.mock("./oneclick", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./oneclick")>();
  return { ...actual, status, submitDeposit };
});

const { track } = await import("./plan");

const BURN = "a".repeat(64);
let n = 0;
/** A deposit address of its own for each test: what was sent is remembered by address and mint. */
const address = () => `0xdeposit${++n}`;

beforeEach(() => {
  getTransfer.mockReset().mockResolvedValue({ state: "delivered", deliveryTx: "0xmint" });
  status.mockReset().mockResolvedValue({ status: "PENDING_DEPOSIT" });
  submitDeposit.mockReset().mockResolvedValue({});
});

describe("telling 1Click about the deposit", () => {
  it("sends one notice once the mint is seen, however often the status is asked", async () => {
    const to = address();
    await Promise.all([track(to, BURN), track(to, BURN)]);
    await track(to, BURN);
    expect(submitDeposit).toHaveBeenCalledTimes(1);
    expect(submitDeposit).toHaveBeenCalledWith("0xmint", to);
  });

  it("sends nothing before the mint, or once 1Click has the deposit", async () => {
    getTransfer.mockResolvedValue({ state: "pending", deliveryTx: null });
    await track(address(), BURN);
    getTransfer.mockResolvedValue({ state: "delivered", deliveryTx: "0xmint" });
    status.mockResolvedValue({ status: "PROCESSING" });
    await track(address(), BURN);
    expect(submitDeposit).not.toHaveBeenCalled();
  });

  it("still reports both legs when the notice fails, and tries again only later", async () => {
    vi.useFakeTimers();
    try {
      const to = address();
      submitDeposit.mockRejectedValue(new Error("1Click is down"));
      await expect(track(to, BURN)).resolves.toMatchObject({
        xebra: { deliveryTx: "0xmint" },
        intents: { status: "PENDING_DEPOSIT" },
      });
      await track(to, BURN);
      expect(submitDeposit).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(61_000);
      await track(to, BURN);
      expect(submitDeposit).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the page's rules for a deposit", () => {
  const now = Date.parse("2026-12-18T12:00:00Z");

  it("refuses a quote whose deadline has passed", () => {
    expect(quoteExpired("2026-12-18T11:59:59Z", now)).toBe(true);
    expect(quoteExpired("2026-12-18T13:00:00Z", now)).toBe(false);
    expect(quoteExpired(undefined, now)).toBe(false);
  });

  it("speaks up only when 1Click is still waiting long after the mint", () => {
    const long = now - UNNOTICED_AFTER_MS;
    expect(depositUnnoticed("PENDING_DEPOSIT", long, now)).toBe(true);
    expect(depositUnnoticed("PENDING_DEPOSIT", long + 1, now)).toBe(false);
    expect(depositUnnoticed("PENDING_DEPOSIT", null, now)).toBe(false);
    expect(depositUnnoticed("PROCESSING", long, now)).toBe(false);
  });
});
