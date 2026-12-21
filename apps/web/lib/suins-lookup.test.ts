import { describe, expect, it, vi } from "vitest";
import { type NameService, lookupSuiName } from "./suins-lookup";

const ADDR = `0x${"ab".repeat(32)}`;
const NOW = 1_700_000_000_000;

describe("lookupSuiName", () => {
  it("returns found for a valid live record", async () => {
    const svc: NameService = {
      lookupName: vi.fn(async () => ({
        response: {
          record: {
            targetAddress: ADDR.toUpperCase().replace("0X", "0x"),
            expirationTimestamp: { seconds: BigInt(Math.floor(NOW / 1000) + 3600) },
          },
        },
      })),
    };
    expect(await lookupSuiName("alice.sui", svc, NOW)).toEqual({
      status: "found",
      address: ADDR,
    });
  });

  it("returns not_found on NOT_FOUND or INVALID_ARGUMENT", async () => {
    const notFound: NameService = {
      lookupName: vi.fn(async () => {
        throw { code: "NOT_FOUND", message: "missing" };
      }),
    };
    expect(await lookupSuiName("missing.sui", notFound, NOW)).toEqual({ status: "not_found" });

    const invalidArg: NameService = {
      lookupName: vi.fn(async () => {
        throw { code: "INVALID_ARGUMENT", message: "bad name" };
      }),
    };
    expect(await lookupSuiName("bad..sui", invalidArg, NOW)).toEqual({ status: "not_found" });
  });

  it("returns expired when expirationTimestamp is in the past or error says expired", async () => {
    const past: NameService = {
      lookupName: vi.fn(async () => ({
        response: {
          record: {
            targetAddress: ADDR,
            expirationTimestamp: { seconds: BigInt(Math.floor(NOW / 1000) - 10) },
          },
        },
      })),
    };
    expect(await lookupSuiName("old.sui", past, NOW)).toEqual({ status: "expired" });

    const errExpired: NameService = {
      lookupName: vi.fn(async () => {
        throw { code: "FAILED_PRECONDITION", message: "Name has expired" };
      }),
    };
    expect(await lookupSuiName("old.sui", errExpired, NOW)).toEqual({ status: "expired" });
  });

  it("returns no_address for missing or zero targetAddress", async () => {
    const zero: NameService = {
      lookupName: vi.fn(async () => ({
        response: { record: { targetAddress: `0x${"0".repeat(64)}` } },
      })),
    };
    expect(await lookupSuiName("zero.sui", zero, NOW)).toEqual({ status: "no_address" });
  });

  it("retries once and returns unavailable when the service is down", async () => {
    const lookupName = vi.fn(async () => {
      throw new Error("UNAVAILABLE");
    });
    expect(await lookupSuiName("alice.sui", { lookupName }, NOW)).toEqual({
      status: "unavailable",
    });
    expect(lookupName).toHaveBeenCalledTimes(2);
  });
});
