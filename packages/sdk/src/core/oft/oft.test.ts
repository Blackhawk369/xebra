import * as fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import {
  OFT_DEPLOYMENTS,
  type OftError,
  convertOftUnits,
  oftCoins,
  oftRoute,
  parseOftAmount,
  readOftDelivery,
} from "./index.js";

const code = (run: () => unknown) => {
  try {
    run();
  } catch (e) {
    return (e as OftError).code;
  }
};

describe("routes", () => {
  it("offers only the coins a route takes", () => {
    expect(oftCoins("stellar", "arbitrum")).toEqual(["USDT0"]);
    expect(oftCoins("stellar", "ethereum")).toEqual(["USDT0", "PYUSD", "USDe"]);
    expect(oftCoins("ethereum", "stellar")).toEqual(["USDT0", "PYUSD", "USDe"]);
    expect(oftCoins("ethereum", "arbitrum")).toEqual([]);
    expect(code(() => oftRoute("PYUSD", "stellar", "arbitrum"))).toBe("no_route");
  });

  it("offers USDT0 to the eight chains that only LayerZero reaches", () => {
    for (const chain of [
      "mantle",
      "berachain",
      "flare",
      "rootstock",
      "megaeth",
      "conflux",
      "stable",
      "tempo",
    ] as const) {
      expect(oftCoins("stellar", chain), chain).toEqual(["USDT0"]);
    }
  });

  it("has a Stellar end for every coin", () => {
    for (const chains of Object.values(OFT_DEPLOYMENTS)) expect(chains.stellar).toBeDefined();
  });
});

describe("amounts", () => {
  it("reads what was typed in each chain's units, and never rounds up", () => {
    expect(parseOftAmount("1.5", 7)).toBe(15_000_000n);
    expect(parseOftAmount("1.500000", 6)).toBe(1_500_000n);
    expect(parseOftAmount("2", 18)).toBe(2n * 10n ** 18n);
    for (const bad of ["1.0000001", "0", "-1", "1e3", "", "1,5"]) {
      expect(
        code(() => parseOftAmount(bad, 7)),
        bad,
      ).toBe("bad_amount");
    }
  });

  const decimals = fc.constantFrom(6, 7, 18);
  it("never converts to more than was there, and loses less than one shared unit", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 30n }), decimals, decimals, (n, from, to) => {
        const back = convertOftUnits(convertOftUnits(n, from, to), to, from);
        expect(back <= n).toBe(true);
        expect(n - back < 10n ** BigInt(from - 6)).toBe(true);
      }),
    );
  });
});

describe("readOftDelivery", () => {
  // Real answers from scan.layerzero-api.com on 21 Dec 2026, cut to the fields read.
  const sent = "e3085a9ca00494e043dc2cde609ff953869b840e31325ea5ac9501452a8bd90c";
  const delivered = "0xa1c56af441fd692622bcdb21f55ea95c81c97066594dfe71100462cbb160dee2";
  const message = (name: string) => ({
    data: [
      {
        status: { name },
        source: { tx: { txHash: sent } },
        destination: { tx: { txHash: delivered } },
      },
    ],
  });
  const reads = (status: number, body: unknown) =>
    readOftDelivery(sent, {
      fetch: vi.fn(async () => new Response(JSON.stringify(body), { status })),
    });

  it.each([
    ["DELIVERED", "delivered"],
    ["INFLIGHT", "on_the_way"],
    ["CONFIRMING", "on_the_way"],
    ["PAYLOAD_STORED", "stuck"],
    ["SOMETHING_NEW", "unknown"],
  ])("reads %s as %s", async (name, state) => {
    expect((await reads(200, message(name))).state).toBe(state);
  });

  it("gives the delivery transaction only once delivered", async () => {
    expect((await reads(200, message("DELIVERED"))).deliveryTx).toBe(delivered);
    expect((await reads(200, message("INFLIGHT"))).deliveryTx).toBeNull();
  });

  it("ignores an answer about another transaction", async () => {
    const other = await readOftDelivery(`0x${"0".repeat(64)}`, {
      fetch: vi.fn(async () => new Response(JSON.stringify(message("DELIVERED")))),
    });
    expect(other).toEqual({ state: "not_seen", deliveryTx: null });
  });

  it("never turns a failed read into an answer about the money", async () => {
    expect((await reads(404, {})).state).toBe("not_seen");
    expect((await reads(500, {})).state).toBe("unknown");
    const down = vi.fn(async () => {
      throw new Error("offline");
    });
    expect((await readOftDelivery(sent, { fetch: down })).state).toBe("unknown");
  });
});
