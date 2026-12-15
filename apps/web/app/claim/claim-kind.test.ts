import { describe, expect, it } from "vitest";
import { STELLAR_DOMAIN, claimKind, stellarClaimRoute } from "./claim-kind";

const EVM_TX = `0x${"cd".repeat(32)}`;
const SUI_TX = "GFXzPj3ZqQh8w5W1nYb3s3m3RzQ6pQe8dJ4hN2uV7kLm";
const SOLANA_TX =
  "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW";
const STELLAR_TX = "cd".repeat(32);

describe("claimKind", () => {
  it("a destination no branch submits to is unsupported", () => {
    expect(claimKind({ destinationDomain: 9 })).toBe("unsupported");
    expect(claimKind({ destinationDomain: 999 })).toBe("unsupported");
  });

  it("Stellar is domain 27", () => {
    expect(STELLAR_DOMAIN).toBe(27);
    expect(claimKind({ destinationDomain: 27 })).toBe("stellar");
  });

  it("what the server read from the message wins over the domain", () => {
    expect(claimKind({ destinationDomain: 6, evm: {} })).toBe("evm");
    expect(claimKind({ destinationDomain: 8, sui: {} })).toBe("sui");
    // An `evm` target on a Solana or Stellar domain is the server's word; it is followed.
    expect(claimKind({ destinationDomain: 5, evm: {} })).toBe("evm");
    expect(claimKind({ destinationDomain: 27, evm: {} })).toBe("evm");
  });

  it("Solana is domain 5", () => {
    expect(claimKind({ destinationDomain: 5 })).toBe("solana");
  });
});

describe("stellarClaimRoute: refusals", () => {
  it("a Stellar burn cannot be minted on Stellar", () => {
    expect(stellarClaimRoute(27, STELLAR_TX)).toBeNull();
  });

  it("a chain with no Stellar claim route", () => {
    expect(stellarClaimRoute(999, EVM_TX)).toBeNull();
    expect(stellarClaimRoute(Number.NaN, EVM_TX)).toBeNull();
  });

  it("a transaction in the wrong form for its chain", () => {
    expect(stellarClaimRoute(8, EVM_TX)).toBeNull();
    expect(stellarClaimRoute(5, EVM_TX)).toBeNull();
    expect(stellarClaimRoute(9, SUI_TX)).toBeNull();
    expect(stellarClaimRoute(6, STELLAR_TX)).toBeNull();
    expect(stellarClaimRoute(6, "")).toBeNull();
  });
});

describe("stellarClaimRoute: the route each source uses", () => {
  it("Sui and Solana name the burn `digest`, unchanged (base58 is case-sensitive)", () => {
    expect(stellarClaimRoute(8, ` ${SUI_TX} `)).toEqual({
      url: "/api/sui-stellar/claim",
      key: "digest",
      tx: SUI_TX,
    });
    expect(stellarClaimRoute(5, SOLANA_TX)).toEqual({
      url: "/api/solana-source/claim",
      key: "digest",
      tx: SOLANA_TX,
    });
  });

  it("Aptos uses its own route, as `tx`", () => {
    expect(stellarClaimRoute(9, EVM_TX)).toEqual({
      url: "/api/aptos/claim",
      key: "tx",
      tx: EVM_TX,
    });
  });

  it("an EVM chain uses /api/stellar-inbound/claim with its domain, as evm-stellar-panel does", () => {
    expect(stellarClaimRoute(6, EVM_TX.toUpperCase().replace("0X", "0x"))).toEqual({
      url: "/api/stellar-inbound/claim?src=6",
      key: "tx",
      tx: EVM_TX,
    });
    expect(stellarClaimRoute(26, EVM_TX)).toEqual({
      url: "/api/stellar-inbound/claim?src=26",
      key: "tx",
      tx: EVM_TX,
    });
    expect(stellarClaimRoute(0, EVM_TX)?.url).toBe("/api/stellar-inbound/claim?src=0");
  });
});
