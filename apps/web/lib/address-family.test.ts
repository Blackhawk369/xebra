import { describe, expect, it } from "vitest";
import {
  addressKind,
  carryAddress,
  friendlyAddressError,
  receiverMismatch,
  receiverRefusal,
  takeCarriedAddress,
} from "./address-family";

const G = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const EVM = "0x1111111111111111111111111111111111111111";
const SOL = "4UXmtLwyV5tRyzuCFtQccrHkepyVDnL29GLsg5LwFN82";
const HEX64 = `0x${"ab".repeat(32)}`;

const NAMES: Record<string, string> = {
  stellar: "Stellar",
  solana: "Solana",
  base: "Base",
  arbitrum: "Arbitrum",
  sui: "Sui",
  aptos: "Aptos",
};
const name = (c: string) => NAMES[c] ?? c;

describe("addressKind", () => {
  it("tells the address families apart by their shape", () => {
    expect(addressKind(G)).toBe("stellar");
    expect(addressKind(EVM)).toBe("evm");
    expect(addressKind(SOL)).toBe("solana");
    expect(addressKind(HEX64)).toBe("hex64");
    expect(addressKind("hello")).toBeNull();
    expect(addressKind("")).toBeNull();
  });

  it("never reads a Stellar address as a Solana one", () => {
    // Stellar's alphabet is a subset of base58 apart from 0, so the Stellar test must come first.
    expect(addressKind(G)).toBe("stellar");
  });
});

describe("receiverMismatch", () => {
  it("says nothing when the address fits the chain it goes to", () => {
    expect(receiverMismatch(G, "stellar", "base", ["stellar"], name)).toBeNull();
    expect(receiverMismatch(EVM, "arbitrum", "stellar", ["arbitrum"], name)).toBeNull();
    expect(receiverMismatch("half an addr", "stellar", "base", ["stellar"], name)).toBeNull();
  });

  it("offers to switch to the one chain the address belongs to, when this source sends there", () => {
    expect(receiverMismatch(SOL, "base", "stellar", ["base", "solana"], name)).toEqual({
      text: "This looks like a Solana address.",
      choices: ["solana"],
      group: false,
    });
  });

  it("says so when that chain is the one the money leaves from", () => {
    expect(receiverMismatch(G, "base", "stellar", ["base", "solana"], name)).toEqual({
      text: "This looks like a Stellar address, and you are sending from Stellar. Paste their Base address.",
      choices: [],
      group: false,
    });
  });

  it("says so when this source cannot send there", () => {
    expect(receiverMismatch(G, "base", "solana", ["base"], name)).toEqual({
      text: "This looks like a Stellar address. Solana does not send to Stellar here yet.",
      choices: [],
      group: false,
    });
  });

  it("asks which chain for an EVM address, since one address works on all of them", () => {
    expect(
      receiverMismatch(EVM, "stellar", "solana", ["stellar", "base", "arbitrum"], name),
    ).toEqual({
      text: "This looks like an address for Base, Arbitrum or a chain like them.",
      choices: ["base", "arbitrum"],
      group: true,
    });
  });

  it("never picks Sui or Aptos for an address both use", () => {
    expect(receiverMismatch(HEX64, "stellar", "base", ["stellar", "sui"], name)).toEqual({
      text: "This looks like a Sui or Aptos address.",
      choices: ["sui"],
      group: true,
    });
  });
});

describe("carryAddress", () => {
  it("keeps the address only onto a chain it was carried for, and only once", () => {
    carryAddress(SOL, ["solana"]);
    expect(takeCarriedAddress("solana")).toBe(SOL);
    expect(takeCarriedAddress("solana")).toBe("");
    carryAddress(EVM, ["base", "arbitrum"]);
    expect(takeCarriedAddress("stellar")).toBe("");
  });
});

describe("receiverRefusal", () => {
  const SECRET = `S${"A".repeat(55)}`;
  const CONTRACT = `C${"A".repeat(55)}`;
  it("names a secret key wherever it is pasted", () => {
    expect(receiverRefusal(SECRET, "stellar")).toBe(
      "That is a secret key, not an address. Never share it. Ask for the address starting with G or M.",
    );
    expect(receiverRefusal(SECRET, "base")).toMatch(/secret key/);
  });
  it("names a Stellar contract address", () => {
    expect(receiverRefusal(CONTRACT, "stellar")).toBe(
      "That is a contract address (starts with C), not someone's wallet. Ask them for the address starting with G or M.",
    );
    expect(receiverRefusal(CONTRACT, "base")).toBeNull();
  });
  it("names the USDC issuer on Stellar", () => {
    expect(receiverRefusal(G, "stellar")).toBe(
      "That address issues USDC. It is not someone's wallet.",
    );
  });
  it("leaves ordinary addresses alone", () => {
    expect(receiverRefusal(SOL, "solana")).toBeNull();
    expect(receiverRefusal(EVM, "base")).toBeNull();
    expect(receiverRefusal("", "stellar")).toBeNull();
  });
});

describe("friendlyAddressError", () => {
  it("says a checksum mismatch is a typo and what to do", () => {
    expect(
      friendlyAddressError(
        "The checksum does not match. There is a typo in this address — check it again.",
        "Base",
      ),
    ).toBe("This address has a typo somewhere. Copy it again from their wallet.");
  });
  it("turns format and length errors into one plain line", () => {
    const plain =
      "This isn't a complete Solana address. Copy it again from their wallet, all of it.";
    expect(
      friendlyAddressError(
        '"0" is not a valid base58 character (0, O, I and l are excluded to avoid lookalikes)',
        "Solana",
      ),
    ).toBe(plain);
    expect(
      friendlyAddressError(
        "a Solana address decodes to 32 bytes, this one decodes to 31",
        "Solana",
      ),
    ).toBe(plain);
    expect(
      friendlyAddressError("A Base address is 0x followed by 40 hex characters.", "Base"),
    ).toBe("This isn't a complete Base address. Copy it again from their wallet, all of it.");
    expect(friendlyAddressError("A Sui address is 0x followed by 64 hex characters.", "Sui")).toBe(
      "This isn't a complete Sui address. Copy it again from their wallet, all of it.",
    );
    expect(
      friendlyAddressError(
        "That is not a Stellar account (G...) or exchange deposit address (M...).",
        "Stellar",
      ),
    ).toBe("This isn't a complete Stellar address. Copy it again from their wallet, all of it.");
  });
  it("names the empty address in plain words", () => {
    expect(friendlyAddressError("that is the all-zero address; nobody controls it", "Solana")).toBe(
      "That is the empty address. Money sent there is gone for good.",
    );
    expect(friendlyAddressError("That is the zero address; nobody controls it.", "Base")).toBe(
      "That is the empty address. Money sent there is gone for good.",
    );
  });
  it("keeps messages that are already plain", () => {
    const burn = "That is a system or burn address, not a wallet. USDC sent there is gone.";
    expect(friendlyAddressError(burn, "Base")).toBe(burn);
  });
});
