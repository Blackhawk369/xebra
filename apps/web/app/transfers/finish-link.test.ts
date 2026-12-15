import { describe, expect, it } from "vitest";
import { finishHref } from "./finish-link";

const STELLAR_TX = "8cef7a8ecd4511f8261f609c705e412a6533108f6928f470e3e62e8e7cbbc641";
const EVM_TX = `0x${"ab".repeat(32)}`;
const SUI_TX = "GFXzPj3ZqQh8w5W1nYb3s3m3RzQ6pQe8dJ4hN2uV7kLm";
const SOLANA_TX =
  "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW";

const row = (over: Partial<Parameters<typeof finishHref>[0]>) => ({
  source: "stellar",
  to: "solana" as string | null,
  sourceTx: STELLAR_TX,
  ...over,
});

describe("finishHref: rows that get no button", () => {
  it("a row whose delivery is recorded", () => {
    expect(finishHref(row({ deliveryTx: "abc" }))).toBeNull();
  });

  it("a source the claim page cannot open", () => {
    expect(finishHref(row({ source: "hyperliquid", sourceTx: EVM_TX }))).toBeNull();
    expect(finishHref(row({ source: "near", sourceTx: EVM_TX }))).toBeNull();
  });

  it("a source switched off on this deployment", () => {
    const off = new Set(["sui", "solana", "aptos"]);
    expect(finishHref(row({ source: "sui", sourceTx: SUI_TX, to: "stellar" }), off)).toBeNull();
    expect(finishHref(row({ source: "solana", sourceTx: SOLANA_TX }), off)).toBeNull();
    expect(finishHref(row({ source: "aptos", sourceTx: EVM_TX }), off)).toBeNull();
  });

  it("a destination the claim page cannot finish on", () => {
    expect(finishHref(row({ to: "aptos" }))).toBeNull();
    expect(finishHref(row({ to: "hyperliquid" }))).toBeNull();
    expect(finishHref(row({ to: "stellar" }))).toBeNull();
  });

  it("a transaction in the wrong form for its chain, which the claim page would not fill in", () => {
    expect(finishHref(row({ sourceTx: EVM_TX }))).toBeNull();
    expect(finishHref(row({ source: "base", sourceTx: STELLAR_TX }))).toBeNull();
    expect(finishHref(row({ source: "sui", sourceTx: EVM_TX }))).toBeNull();
    expect(finishHref(row({ source: "solana", sourceTx: STELLAR_TX }))).toBeNull();
    expect(finishHref(row({ source: "aptos", sourceTx: SUI_TX }))).toBeNull();
  });
});

describe("finishHref: the link each source gets", () => {
  it("a Stellar burn is found by its hash alone", () => {
    expect(finishHref(row({}))).toBe(`/claim?tx=${STELLAR_TX}`);
  });

  it("Sui is src=8, Solana src=5, Aptos src=9", () => {
    expect(finishHref(row({ source: "sui", sourceTx: SUI_TX, to: "stellar" }))).toBe(
      `/claim?tx=${SUI_TX}&src=8`,
    );
    expect(finishHref(row({ source: "solana", sourceTx: SOLANA_TX, to: "base" }))).toBe(
      `/claim?tx=${SOLANA_TX}&src=5`,
    );
    expect(finishHref(row({ source: "aptos", sourceTx: EVM_TX, to: "stellar" }))).toBe(
      `/claim?tx=${EVM_TX}&src=9`,
    );
  });

  it("an EVM chain uses its CCTP domain, and its hash is lower-cased", () => {
    expect(
      finishHref(
        row({ source: "monad", sourceTx: EVM_TX.toUpperCase().replace("0X", "0x"), to: "sui" }),
      ),
    ).toBe(`/claim?tx=${EVM_TX}&src=15`);
    expect(finishHref(row({ source: "arc", sourceTx: EVM_TX, to: "base" }))).toBe(
      `/claim?tx=${EVM_TX}&src=26`,
    );
    expect(finishHref(row({ source: "base", sourceTx: EVM_TX, to: "stellar" }))).toBe(
      `/claim?tx=${EVM_TX}&src=6`,
    );
  });

  it("an unknown destination still gets the button: the claim page reads it from Circle", () => {
    expect(finishHref(row({ source: "sui", sourceTx: SUI_TX, to: null }))).toBe(
      `/claim?tx=${SUI_TX}&src=8`,
    );
  });
});
