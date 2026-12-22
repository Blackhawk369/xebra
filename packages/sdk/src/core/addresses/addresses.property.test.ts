import { StrKey } from "@stellar/stellar-base";
import { describe, expect, it } from "vitest";
import {
  isMuxedStellarAddress,
  isStellarRecipient,
  stellarAccountOf,
} from "../cctp/sui-stellar.js";
import { checkEvmAddress } from "./evm.js";
import { checkSuiAddress } from "./sui.js";

function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomBytes(rand: () => number, len: number): Buffer {
  const b = Buffer.alloc(len);
  for (let i = 0; i < len; i++) b[i] = Math.floor(rand() * 256);
  return b;
}

describe("SDK address check properties", () => {
  it("flags or refuses any single-character flip in a valid EIP-55 checksummed EVM address", () => {
    const valid = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
    const rules = { chainName: "Ethereum", unsafe: {} };
    expect(checkEvmAddress(valid, rules).ok).toBe(true);

    for (let i = 2; i < valid.length; i++) {
      const ch = valid.charAt(i);
      const flipped =
        ch >= "a" && ch <= "f"
          ? ch.toUpperCase()
          : ch >= "A" && ch <= "F"
            ? ch.toLowerCase()
            : ch === "0"
              ? "1"
              : "0";
      const mutated = valid.slice(0, i) + flipped + valid.slice(i + 1);
      const res = checkEvmAddress(mutated, rules);
      // Either refused (ok: false) or flagged as a checksum mismatch.
      expect(!res.ok || Boolean("warning" in res && res.warning), `index ${i}: ${mutated}`).toBe(
        true,
      );
    }
  });

  it("never accepts 20-byte EVM addresses as valid Sui addresses", () => {
    const rand = mulberry32(46501);
    for (let i = 0; i < 100; i++) {
      const evm = `0x${randomBytes(rand, 20).toString("hex")}`;
      expect(checkSuiAddress(evm).ok).toBe(false);
    }
  });

  it("round-trips generated Stellar G... and muxed M... addresses", () => {
    const rand = mulberry32(46502);
    for (let i = 0; i < 100; i++) {
      const pub = randomBytes(rand, 32);
      const g = StrKey.encodeEd25519PublicKey(pub);
      expect(isStellarRecipient(g)).toBe(true);
      expect(isMuxedStellarAddress(g)).toBe(false);
      expect(stellarAccountOf(g)).toBe(g);

      // Single-character mutation in G... is always rejected by CRC-16 checksum.
      const badChar = g[10] === "A" ? "B" : "A";
      const badG = `${g.slice(0, 10)}${badChar}${g.slice(11)}`;
      expect(isStellarRecipient(badG)).toBe(false);

      const muxedRaw = Buffer.concat([pub, randomBytes(rand, 8)]);
      const m = StrKey.encodeMed25519PublicKey(muxedRaw);
      expect(isStellarRecipient(m)).toBe(true);
      expect(isMuxedStellarAddress(m)).toBe(true);
      expect(stellarAccountOf(m)).toBe(g);
    }
  });
});
