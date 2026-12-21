import { describe, expect, it } from "vitest";
import {
  mergeBalancesIntoGroups,
  mergeChainBalances,
  prioritizeSources,
  readSourceBalancesBatched,
} from "./source-balances";

const NAMES: Record<string, string> = {
  stellar: "Stellar",
  base: "Base",
  arbitrum: "Arbitrum",
  solana: "Solana",
  sui: "Sui",
  aptos: "Aptos",
  arc: "Arc",
  monad: "Monad",
};

describe("mergeChainBalances", () => {
  it("keeps finite non-negative numbers and drops failed/null/undefined/NaN readings", () => {
    expect(
      mergeChainBalances({
        base: 42.5,
        arbitrum: 0,
        solana: null,
        sui: undefined,
        aptos: Number.NaN,
        arc: Number.POSITIVE_INFINITY,
        monad: -1,
      }),
    ).toEqual({
      base: 42.5,
      arbitrum: 0,
    });
  });
});

describe("mergeBalancesIntoGroups", () => {
  it("puts chains with positive balances in 'Your money', largest first, and hides failed reads", () => {
    const groups = mergeBalancesIntoGroups(
      ["sui", "base", "arbitrum", "aptos", "stellar", "solana", "arc"],
      {
        base: 58.2,
        arbitrum: 132.4,
        stellar: null, // failed read: must not appear in Your money or pretend to be 0
        solana: 0, // known zero: not in Your money
        arc: 12.75,
      },
      { names: NAMES, query: "" },
    );

    expect(groups).toEqual([
      { title: "Your money", keys: ["arbitrum", "base", "arc"] },
      { title: "Popular", keys: ["stellar", "solana", "sui"] },
      { title: "All networks", keys: ["aptos"] },
    ]);
  });

  it("omits the 'Your money' group entirely when every read failed or was zero", () => {
    const groups = mergeBalancesIntoGroups(
      ["stellar", "base", "aptos"],
      { stellar: null, base: 0, aptos: undefined },
      { names: NAMES, query: "" },
    );
    expect(groups.map((g) => g.title)).toEqual(["Popular", "All networks"]);
  });
});

describe("prioritizeSources", () => {
  it("orders popular networks first and deduplicates entries", () => {
    expect(prioritizeSources(["arc", "monad", "base", "stellar", "base"])).toEqual([
      "stellar",
      "base",
      "arc",
      "monad",
    ]);
  });
});

describe("readSourceBalancesBatched", () => {
  it("caps in-flight reads to the concurrency limit and omits thrown/null reads", async () => {
    let active = 0;
    let peak = 0;
    const sources = ["arc", "monad", "base", "arbitrum", "solana", "stellar", "sui", "aptos"];

    const result = await readSourceBalancesBatched(
      sources,
      async (chain) => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 5));
        active -= 1;
        if (chain === "monad") throw new Error("rpc timeout");
        if (chain === "sui") return null;
        if (chain === "base") return 15.5;
        if (chain === "stellar") return 100;
        return 0;
      },
      { concurrency: 3 },
    );

    expect(peak).toBeLessThanOrEqual(3);
    expect(result).toEqual({
      stellar: 100,
      base: 15.5,
      arbitrum: 0,
      solana: 0,
      arc: 0,
      aptos: 0,
    });
    expect("monad" in result).toBe(false);
    expect("sui" in result).toBe(false);
  });
});
