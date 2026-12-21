import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { STELLAR_RECIPIENT_FORMAT, checkStellarRecipient } from "./stellar.js";

const ACCOUNT = Keypair.random().publicKey();
// An exchange deposit address: the account's 32-byte key followed by an 8-byte deposit id.
const DEPOSIT = StrKey.encodeMed25519PublicKey(
  Buffer.concat([
    StrKey.decodeEd25519PublicKey(ACCOUNT),
    Buffer.from([0, 0, 0, 0, 0x49, 0x96, 0x02, 0xd2]),
  ]),
);
const CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 7));

describe("checkStellarRecipient", () => {
  it("accepts a G account and an M exchange deposit address, trimmed", () => {
    expect(checkStellarRecipient(` ${ACCOUNT} `)).toEqual({ ok: true });
    expect(DEPOSIT.startsWith("M")).toBe(true);
    expect(checkStellarRecipient(DEPOSIT)).toEqual({ ok: true });
  });

  it("is quiet while empty", () => {
    expect(checkStellarRecipient("   ")).toEqual({ ok: false });
  });

  it("refuses a C contract and anything else with the app's sentence", () => {
    expect(checkStellarRecipient(CONTRACT)).toEqual({ ok: false, error: STELLAR_RECIPIENT_FORMAT });
    const typo = `${ACCOUNT.slice(0, -1)}${ACCOUNT.endsWith("A") ? "B" : "A"}`;
    expect(checkStellarRecipient(typo).error).toBe(STELLAR_RECIPIENT_FORMAT);
    expect(checkStellarRecipient("0x5b38da6a701c568545dcfcb03fcb875f56beddc4").error).toBe(
      STELLAR_RECIPIENT_FORMAT,
    );
  });
});
