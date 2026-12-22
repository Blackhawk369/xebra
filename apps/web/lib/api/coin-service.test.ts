import type { OftSend } from "@xebra/sdk/build";
import { type OftDelivery, OftError } from "@xebra/sdk/core";
import { describe, expect, it, vi } from "vitest";
import { type CoinDeps, createCoinService } from "./coin-service";
import { routesToWire } from "./wire";

const G = "GATISXX6BZ6NC7IKQBY37CJD4SOZL3CYZJWXEDG6JVIY4WBS6KXJHN6Q";
const FEE_G = "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI";
const FEE_EVM = "0x2222222222222222222222222222222222222222";
const ANYONE = { product: "transfer", partner: null } as const;
const TABLE = [{ id: "default", bps: 1n, fixed: 10_000n, cap: null, min: 0n }] as const;

const built = (ids: OftSend["steps"][number]["id"][]): OftSend => ({
  steps: ids.map((id) => ({
    id,
    tx: {
      kind: "evm",
      to: "0x3333333333333333333333333333333333333333",
      data: "0x",
      value: id === "send" ? "123" : "0",
    },
  })),
  amount: 0n,
  minReceived: 0n,
  nativeFee: 123n,
});

function setup(
  over: Partial<CoinDeps> = {},
  delivery: OftDelivery = { state: "on_the_way", deliveryTx: null },
) {
  const stellar = vi.fn(async (_p: Record<string, unknown>) => ({
    ...built(["send", "fee"]),
    steps: [
      {
        id: "send" as const,
        tx: { kind: "stellar" as const, xdr: "AAAA", networkPassphrase: "p" },
      },
      { id: "fee" as const, tx: { kind: "stellar" as const, xdr: "BBBB", networkPassphrase: "p" } },
    ],
  }));
  const evm = vi.fn(async (_p: Record<string, unknown>) => built(["approve", "send", "fee"]));
  const nativeFee = vi.fn(async (_p: Record<string, unknown>) => 12_345_678n);
  const deps: CoinDeps = {
    feeAddresses: { stellar: FEE_G, evm: FEE_EVM },
    stellar: { rpcUrl: "x", networkPassphrase: "p" },
    evmClient: () => ({}) as never,
    sdk: { stellar, evm, nativeFee, delivery: vi.fn(async () => delivery) } as never,
    ...over,
  };
  return { svc: createCoinService(deps, () => 1_000_000, TABLE), stellar, evm, nativeFee };
}

describe("which coin routes are offered", () => {
  it("lists a direction only while its fee address is set", () => {
    const both = setup().svc.routes();
    expect(both.some((r) => r.from === "stellar" && r.to === "arbitrum")).toBe(true);
    expect(both.some((r) => r.from === "arbitrum" && r.to === "stellar")).toBe(true);
    const noStellar = setup({ feeAddresses: { stellar: null, evm: FEE_EVM } }).svc.routes();
    expect(noStellar.some((r) => r.from === "stellar")).toBe(false);
    expect(noStellar.some((r) => r.to === "stellar")).toBe(true);
    expect(setup({ feeAddresses: { stellar: null, evm: null } }).svc.routes()).toEqual([]);
  });

  it("carries each pair's coins, and USDT0 reaches more chains than PYUSD", () => {
    const r = setup().svc.routes();
    expect(r.find((x) => x.from === "stellar" && x.to === "ethereum")?.coins).toEqual([
      "USDT0",
      "PYUSD",
      "USDe",
    ]);
    expect(r.find((x) => x.from === "stellar" && x.to === "ink")?.coins).toEqual(["USDT0"]);
  });

  it("never lists a chain the public API does not name", () => {
    const names = setup()
      .svc.routes()
      .flatMap((r) => [r.from, r.to]);
    expect(names).not.toContain("mantle");
  });

  it("adds coins to the wire, merging a pair USDC also has", () => {
    const wire = routesToWire(
      [
        {
          from: "stellar",
          name: "Stellar",
          to: [{ id: "ethereum", name: "Ethereum", speeds: ["standard"] }],
        },
      ],
      true,
      setup().svc.routes(),
    );
    expect(wire.routes.find((r) => r.from === "stellar" && r.to === "ethereum")?.coins).toEqual([
      "USDC",
      "USDT0",
      "PYUSD",
      "USDe",
    ]);
    // A pair only LayerZero reaches is its own route.
    expect(wire.routes.find((r) => r.from === "stellar" && r.to === "ink")?.coins).toEqual([
      "USDT0",
    ]);
  });
});

describe("a quote", () => {
  it("prices Xebra's fee as for USDC, in the coin, with LayerZero's fee shown apart", async () => {
    const { svc, nativeFee } = setup();
    const q = await svc.quote({
      coin: "USDT0",
      from: "stellar",
      to: "arbitrum",
      amount: 100_000_000n,
      pricing: ANYONE,
    });
    // 0.01% of 100 plus 0.01.
    expect(q.fees.xebra).toBe(20_000n);
    expect(q.fees).toMatchObject({ circle: 0n, delivery: 0n, total: 20_000n });
    expect(q.recipientGets).toBe(99_980_000n);
    expect(q.coin).toBe("USDT0");
    expect(q.fees.network).toEqual({ units: 12_345_678n, decimals: 7, token: "XLM" });
    // LayerZero is asked about what is actually sent, in Stellar's 7 decimals.
    expect(nativeFee.mock.calls[0]?.[0]).toMatchObject({ amount: 999_800_000n });
  });

  it("names the gas coin of an EVM source", async () => {
    const q = await setup().svc.quote({
      coin: "USDT0",
      from: "arbitrum",
      to: "stellar",
      amount: 5_000_000n,
      pricing: ANYONE,
    });
    expect(q.fees.network).toMatchObject({ token: "ETH", decimals: 18 });
  });

  it("refuses a route it does not offer, and an amount the fee would eat", async () => {
    const { svc } = setup();
    await expect(
      svc.quote({ coin: "PYUSD", from: "stellar", to: "ink", amount: 5_000_000n, pricing: ANYONE }),
    ).rejects.toMatchObject({ code: "route_unavailable" });
    await expect(
      svc.quote({
        coin: "DOGE",
        from: "stellar",
        to: "ethereum",
        amount: 5_000_000n,
        pricing: ANYONE,
      }),
    ).rejects.toMatchObject({ code: "route_unavailable" });
    await expect(
      svc.quote({
        coin: "USDT0",
        from: "stellar",
        to: "arbitrum",
        amount: 20_000n,
        pricing: ANYONE,
      }),
    ).rejects.toMatchObject({ code: "amount_below_minimum" });
  });

  it("says plainly when LayerZero cannot be asked", async () => {
    const { svc, nativeFee } = setup();
    nativeFee.mockRejectedValueOnce(new OftError("quote_failed", "x"));
    await expect(
      svc.quote({
        coin: "USDT0",
        from: "stellar",
        to: "arbitrum",
        amount: 5_000_000n,
        pricing: ANYONE,
      }),
    ).rejects.toMatchObject({ code: "upstream_unavailable" });
  });
});

describe("a build", () => {
  it("passes the fee to the SDK in the coin's own units, and returns send then fee", async () => {
    const { svc, stellar } = setup();
    const b = await svc.build({
      coin: "USDT0",
      from: "stellar",
      to: "arbitrum",
      amount: 100_000_000n,
      sender: G,
      recipient: "0x000000000000000000000000000000000000dEaD",
      pricing: ANYONE,
    });
    expect(stellar.mock.calls[0]?.[0]).toMatchObject({
      amount: 1_000_000_000n,
      fee: { to: FEE_G, amount: 200_000n },
    });
    expect(b.steps.map((s) => s.id)).toEqual(["send", "fee"]);
    expect(b.steps.every((s) => s.chain === "stellar")).toBe(true);
    expect(b.quote.fees.xebra).toBe(20_000n);
  });

  it("returns the approval, the send with LayerZero's fee as value, then the fee, from an EVM chain", async () => {
    const { svc, evm } = setup();
    const b = await svc.build({
      coin: "USDT0",
      from: "ethereum",
      to: "stellar",
      amount: 5_000_000n,
      sender: "0x1111111111111111111111111111111111111111",
      recipient: G,
      pricing: ANYONE,
    });
    expect(evm.mock.calls[0]?.[0]).toMatchObject({
      amount: 5_000_000n,
      fee: { to: FEE_EVM, amount: 10_500n },
    });
    expect(b.steps.map((s) => s.id)).toEqual(["approve", "send", "fee"]);
    expect(b.steps[1]?.tx).toMatchObject({ kind: "evm", chainId: 1, value: "123" });
    expect(b.steps[2]?.tx).toMatchObject({ value: "0" });
  });

  it("scales a coin with more decimals on the source chain", async () => {
    const { svc, evm } = setup();
    await svc.build({
      coin: "USDe",
      from: "ethereum",
      to: "stellar",
      amount: 5_000_000n,
      sender: "0x1111111111111111111111111111111111111111",
      recipient: G,
      pricing: ANYONE,
    });
    // USDe has 18 decimals on Ethereum: 5 USDe is 5e18, and the fee 0.0105 is 1.05e16.
    expect(evm.mock.calls[0]?.[0]).toMatchObject({
      amount: 5_000_000_000_000_000_000n,
      fee: { amount: 10_500_000_000_000_000n },
    });
  });

  it("refuses a fee limit below the fee, and a sender that is not the source chain's kind", async () => {
    const { svc } = setup();
    const base = {
      coin: "USDT0",
      from: "stellar",
      to: "arbitrum",
      amount: 100_000_000n,
      recipient: "0x000000000000000000000000000000000000dEaD",
      pricing: ANYONE,
    } as const;
    await expect(svc.build({ ...base, sender: G, maxTotalFee: 10_000n })).rejects.toMatchObject({
      code: "fee_above_limit",
    });
    await expect(
      svc.build({ ...base, sender: "0x1111111111111111111111111111111111111111" }),
    ).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("words each SDK refusal for a person, and nothing was built", async () => {
    const { svc, stellar } = setup();
    const ask = () =>
      svc.build({
        coin: "PYUSD",
        from: "stellar",
        to: "ethereum",
        amount: 5_000_000n,
        sender: G,
        recipient: "0x000000000000000000000000000000000000dEaD",
        pricing: ANYONE,
      });
    stellar.mockRejectedValueOnce(new OftError("paused", "paused"));
    await expect(ask()).rejects.toMatchObject({ code: "route_unavailable" });
    stellar.mockRejectedValueOnce(
      new OftError("insufficient_balance", "Your wallet holds less PYUSD than that."),
    );
    await expect(ask()).rejects.toMatchObject({ code: "insufficient_balance" });
    stellar.mockRejectedValueOnce(
      new OftError("recipient_cannot_receive", "No contract exists at that address."),
    );
    await expect(ask()).rejects.toMatchObject({ code: "invalid_recipient" });
  });
});

describe("a status", () => {
  const read = (d: OftDelivery) =>
    setup({}, d).svc.status({ chain: "stellar", tx: "ab".repeat(32), coin: "USDT0" });

  it("maps each LayerZero state to a delivery state, with the coins safe when stuck", async () => {
    expect(await read({ state: "delivered", deliveryTx: "0xabc" })).toMatchObject({
      state: "delivered",
      deliveryTx: "0xabc",
      claimUrl: null,
    });
    expect(await read({ state: "on_the_way", deliveryTx: null })).toMatchObject({
      state: "delivering",
    });
    expect(await read({ state: "not_seen", deliveryTx: null })).toMatchObject({ state: "pending" });
    const stuck = await read({ state: "stuck", deliveryTx: null });
    expect(stuck.state).toBe("failed");
    expect(stuck.reason).toMatch(/not lost/);
  });

  it("says it does not know, never that nothing arrived, when LayerZero cannot be read", async () => {
    await expect(read({ state: "unknown", deliveryTx: null })).rejects.toMatchObject({
      code: "upstream_unavailable",
    });
  });

  it("refuses a chain the coin does not start on", async () => {
    await expect(
      setup().svc.status({ chain: "solana", tx: "x", coin: "USDT0" }),
    ).rejects.toMatchObject({ code: "route_unavailable" });
  });
});
