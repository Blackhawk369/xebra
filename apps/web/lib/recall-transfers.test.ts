import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  hasRememberedSuiTransfer,
  isAptosDestination,
  recallAptosTransfer,
  recallSolanaTransfer,
  recallSuiEvm,
} from "./recall-transfers";

function installWindow(search = "") {
  const store = new Map<string, string>();
  const localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };
  vi.stubGlobal("window", { localStorage, location: { search } });
  return localStorage;
}

describe("recall-transfers", () => {
  beforeEach(() => {
    installWindow();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("recalls a saved Sui -> EVM transfer and flags hasRememberedSuiTransfer", () => {
    const digest = "F1gMYaeFYnm11TZMGEEaPTRxF2fXrHdMzNFGBaiVtE3b";
    window.localStorage.setItem(
      "xebra.sui-evm.transfer",
      JSON.stringify({ digest, chain: "base", at: 1700 }),
    );
    expect(recallSuiEvm()).toEqual({ digest, chain: "base", at: 1700 });
    expect(hasRememberedSuiTransfer()).toBe(true);
  });

  it("recalls a saved Sui -> Stellar digest or ?tx= digest", () => {
    const digest = "AZdwsSatMnBoLMJ6yiqBK1tJJG9PPvDXon24KJT2cmRV";
    expect(hasRememberedSuiTransfer()).toBe(false);
    window.localStorage.setItem("xebra.sui-stellar.digest", digest);
    expect(hasRememberedSuiTransfer()).toBe(true);

    installWindow(`?tx=${digest}`);
    expect(hasRememberedSuiTransfer()).toBe(true);
  });

  it("recalls a saved Aptos transfer and validates destinations", () => {
    const tx = `0x${"ab".repeat(32)}`;
    window.localStorage.setItem(
      "xebra.aptos.transfer",
      JSON.stringify({ tx, to: "stellar", at: 123 }),
    );
    expect(recallAptosTransfer()).toEqual({ tx, to: "stellar", at: 123 });
    expect(isAptosDestination("solana")).toBe(true);
    expect(isAptosDestination("base")).toBe(true);
    expect(isAptosDestination("unknown-chain")).toBe(false);
  });

  it("recalls a saved Solana transfer and ignores corrupt entries", () => {
    const tx =
      "58dVHAebBDVHWpjRYeGn52YJB8MFsLkgJHefcNgMBgkpYN7LxzdpGNE1tnGcPzGmwFLbDTqg7C7kHzCh4Ja6HZs5";
    window.localStorage.setItem(
      "xebra.solana-source.transfer",
      JSON.stringify({ tx, to: "base", at: 456 }),
    );
    expect(recallSolanaTransfer()).toEqual({ tx, to: "base", at: 456 });

    window.localStorage.setItem("xebra.solana-source.transfer", "{bad-json");
    expect(recallSolanaTransfer()).toBeNull();
  });
});
