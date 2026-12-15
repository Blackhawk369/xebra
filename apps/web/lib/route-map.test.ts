import { describe, expect, it } from "vitest";
import { chainGroups, choose, pickable } from "./route-map";

const MAP = {
  stellar: ["solana", "base", "sui"],
  base: ["stellar", "arbitrum", "solana"],
  arbitrum: ["base", "stellar"],
  solana: ["base"],
};
const NAMES: Record<string, string> = {
  stellar: "Stellar",
  base: "Base",
  arbitrum: "Arbitrum",
  solana: "Solana",
  sui: "Sui",
  aptos: "Aptos",
};

describe("pickable: what each list offers (hidden, never greyed)", () => {
  it("From lists every source", () => {
    expect(pickable(MAP, { from: "base", to: "stellar" }, "from").sort()).toEqual(
      ["arbitrum", "base", "solana", "stellar"].sort(),
    );
  });

  it("To lists only what From reaches, plus From when the reverse route exists (a swap)", () => {
    expect(pickable(MAP, { from: "base", to: "stellar" }, "to")).toEqual([
      "stellar",
      "arbitrum",
      "solana",
      "base",
    ]);
  });

  it("To leaves out From when the reverse route does not exist", () => {
    expect(pickable(MAP, { from: "stellar", to: "sui" }, "to")).toEqual(["solana", "base", "sui"]);
  });
});

describe("choose", () => {
  it("picking the other side's chain swaps them when the reverse route exists", () => {
    expect(choose(MAP, { from: "base", to: "stellar" }, "to", "base")).toEqual({
      from: "stellar",
      to: "base",
    });
    expect(choose(MAP, { from: "base", to: "stellar" }, "from", "stellar")).toEqual({
      from: "stellar",
      to: "base",
    });
  });

  it("a new From that cannot reach the current To moves To to the first place it reaches", () => {
    expect(choose(MAP, { from: "base", to: "arbitrum" }, "from", "solana")).toEqual({
      from: "solana",
      to: "base",
    });
  });

  it("picking the current To as From with no reverse route moves To on, never leaves From = To", () => {
    expect(choose(MAP, { from: "stellar", to: "sui" }, "from", "solana")).toEqual({
      from: "solana",
      to: "base",
    });
    const r = choose(MAP, { from: "solana", to: "base" }, "from", "base");
    expect(r.from).toBe("base");
    expect(r.to).not.toBe("base");
  });

  it("keeps To when the new From reaches it", () => {
    expect(choose(MAP, { from: "base", to: "stellar" }, "from", "arbitrum")).toEqual({
      from: "arbitrum",
      to: "stellar",
    });
  });

  it("ignores a chain that is not offered", () => {
    expect(choose(MAP, { from: "solana", to: "base" }, "to", "aptos")).toEqual({
      from: "solana",
      to: "base",
    });
  });
});

describe("chainGroups: Your money, Popular, All networks A-Z", () => {
  it("puts chains with a balance first, largest first, then popular, then the rest A-Z", () => {
    const g = chainGroups(["sui", "base", "arbitrum", "aptos", "stellar", "solana"], {
      names: NAMES,
      balances: { arbitrum: 132.4, base: 58.2 },
      query: "",
    });
    expect(g).toEqual([
      { title: "Your money", keys: ["arbitrum", "base"] },
      { title: "Popular", keys: ["stellar", "solana", "sui"] },
      { title: "All networks", keys: ["aptos"] },
    ]);
  });

  it("filters by name, case-insensitive, and drops empty groups", () => {
    expect(chainGroups(["sui", "solana", "stellar"], { names: NAMES, query: "SO" })).toEqual([
      { title: "Popular", keys: ["solana"] },
    ]);
    expect(chainGroups(["sui"], { names: NAMES, query: "zz" })).toEqual([]);
  });
});
