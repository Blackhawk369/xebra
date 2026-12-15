import { describe, expect, it } from "vitest";
import { autoDestination, notePicked, pickedHere, sourceForWallet, wasPicked } from "./auto-pick";

const G = "GDZZZXIMQ3JN3T7KN7I2G5DKOEFPHXKAHVC66GKUV2HZO6D4YC3QRAGJ";
const SOL = "7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV";
const EVM = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
const HEX64 = `0x${"ab".repeat(32)}`;

describe("sourceForWallet", () => {
  const sources = ["stellar", "solana", "sui", "base", "arbitrum"];
  it("starts From where the wallet is", () => {
    expect(sourceForWallet({ family: "stellar" }, sources)).toBe("stellar");
    expect(sourceForWallet({ family: "solana" }, sources)).toBe("solana");
    expect(sourceForWallet({ family: "sui" }, sources)).toBe("sui");
    expect(sourceForWallet({ family: "evm", chainId: 42161 }, sources)).toBe("arbitrum");
  });
  it("leaves From alone when that chain is not a source here or the network is unknown", () => {
    expect(sourceForWallet({ family: "aptos" }, sources)).toBeNull();
    expect(sourceForWallet({ family: "evm", chainId: 10 }, sources)).toBeNull();
    expect(sourceForWallet({ family: "evm" }, sources)).toBeNull();
  });
});

describe("autoDestination", () => {
  const options = ["solana", "base", "arbitrum", "sui", "aptos"];
  it("sends a pasted address to the chain it belongs to", () => {
    expect(autoDestination(SOL, "base", "stellar", options)).toBe("solana");
    expect(autoDestination(G, "base", "solana", ["stellar", "base"])).toBe("stellar");
  });
  it("keeps the chosen chain when the address already fits it", () => {
    expect(autoDestination(EVM, "arbitrum", "stellar", options)).toBeNull();
    expect(autoDestination(SOL, "solana", "stellar", options)).toBeNull();
    expect(autoDestination(HEX64, "aptos", "stellar", options)).toBeNull();
  });
  it("puts an EVM address on the most-used EVM destination on offer", () => {
    expect(autoDestination(EVM, "solana", "stellar", options)).toBe("base");
    expect(autoDestination(EVM, "solana", "stellar", ["solana", "arbitrum", "polygon"])).toBe(
      "arbitrum",
    );
  });
  it("never moves to a route that is off, or guesses between Sui and Aptos", () => {
    expect(autoDestination(SOL, "base", "stellar", ["base", "arbitrum"])).toBeNull();
    expect(autoDestination(G, "base", "stellar", ["base", "stellar"])).toBeNull();
    expect(autoDestination(HEX64, "base", "stellar", options)).toBeNull();
    expect(autoDestination(HEX64, "base", "stellar", ["base", "sui"])).toBe("sui");
    expect(autoDestination("0x12", "solana", "stellar", options)).toBeNull();
  });
});

describe("the address-chosen To", () => {
  it("is said for that address on that chain only, and never switched for twice", () => {
    expect(wasPicked(SOL)).toBe(false);
    notePicked(` ${SOL} `, "solana");
    expect(pickedHere(SOL, "solana")).toBe(true);
    expect(pickedHere(SOL, "base")).toBe(false);
    expect(pickedHere(G, "solana")).toBe(false);
    expect(wasPicked(SOL)).toBe(true);
  });
});
