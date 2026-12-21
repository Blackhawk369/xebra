import { Account, Keypair, MuxedAccount, StrKey } from "@stellar/stellar-base";
import { encodeDepositForBurnWithHook } from "@xebra/cctp-evm";
import { describe, expect, it } from "vitest";
import {
  STELLAR_CCTP_FORWARDER,
  burnDestinationCaller,
  forwarderAsSuiAddress,
  isStellarRecipient,
  parseMessage,
  stellarAccountOf,
  stellarBurnRecipient,
  stellarForwardHook,
  verifyMessage,
} from "./sui-stellar.js";

const TOKEN_MESSENGER = "CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL";
const RECIPIENT = "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI";
/** RECIPIENT with the numeric id 1234567890: what an exchange hands out as a deposit address. */
const MUXED = "MBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMAAAAAAETFQC2KFIW";
const CONTRACT = "CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL";

/**
 * The CCTP message Sui's mainnet contracts emitted when this exact burn was simulated on 2026-11-05
 * (1 USDC, destination domain 27, recipient above). Real bytes, not a hand-built imitation, so a
 * layout mistake in the parser cannot hide behind a matching mistake in the fixture.
 */
const REAL_MESSAGE = Buffer.from(
  "AAAAAQAAAAgAAAAbAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD0eEKitaxEg3MZJ6dQAXWpNU0uzNlDEqpZHsULnoZX5gmjdz/9H/Nh+DFdYprfF9Pkcw/QCmkAcVQx7UsUKt7SAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAfQAAAAAAAAAAE/LijRY+JQQqx8lUPBVnWvWqXTwn28ZWpn839Ck6P973K9IP8vgoGAG7BbfCkXkCaTMlb6uv6xPpTv2N28/PKRAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPQkCfY0JXCQaTNv7BCL1LppqPPSPoqyNzEfPOWK4rsO1NfwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA4R0JaWE43UElSWkdOTUhHQTdNVVVVRjRHV1BZNUFZUFY2TFk0VVYyR0w2VkpHSVFSWEZETk1BREk=",
  "base64",
);

function tampered(offset: number, value: number): Buffer {
  const copy = Buffer.from(REAL_MESSAGE);
  copy[offset] = value;
  return copy;
}

/** Header bytes 108..140 are the message's destinationCaller. */
function withCaller(caller: Buffer): Buffer {
  const copy = Buffer.from(REAL_MESSAGE);
  caller.copy(copy, 108);
  return copy;
}

function forwarderBytes(): Buffer {
  return Buffer.from(StrKey.decodeContract(STELLAR_CCTP_FORWARDER));
}

describe("burnDestinationCaller", () => {
  // Circle: on a burn to Stellar, BOTH mintRecipient and destinationCaller must be the
  // CctpForwarder. With a zero caller anyone can call receive_message directly, which mints into
  // the forwarder without paying the recipient, and the USDC is stuck for good.
  it("is the forwarder, never zero", () => {
    expect(burnDestinationCaller()).toBe(forwarderAsSuiAddress());
    expect(burnDestinationCaller()).toBe(`0x${forwarderBytes().toString("hex")}`);
    expect(BigInt(burnDestinationCaller())).not.toBe(0n);
  });
});

describe("stellarForwardHook", () => {
  it("is the 32-byte header plus the address text", () => {
    const hook = Buffer.from(stellarForwardHook(RECIPIENT));
    expect(hook.length).toBe(32 + 56);
    expect(hook.readUInt32BE(24)).toBe(0);
    expect(hook.readUInt32BE(28)).toBe(56);
    expect(hook.subarray(32).toString()).toBe(RECIPIENT);
  });

  it("rejects something that is not a Stellar address", () => {
    expect(() => stellarForwardHook("0xabc")).toThrow(/Invalid Stellar address/);
  });

  it("matches the hook inside a message Sui really emitted", () => {
    const parsed = parseMessage(REAL_MESSAGE);
    expect(Buffer.from(stellarForwardHook(RECIPIENT)).equals(parsed.hookData)).toBe(true);
  });
});

describe("muxed (M...) recipients", () => {
  it("are what stellar-base builds for that account and id", () => {
    expect(new MuxedAccount(new Account(RECIPIENT, "0"), "1234567890").accountId()).toBe(MUXED);
  });

  it("are Stellar recipients, as G... and C... are; anything else is not", () => {
    expect(isStellarRecipient(MUXED)).toBe(true);
    expect(isStellarRecipient(RECIPIENT)).toBe(true);
    expect(isStellarRecipient(CONTRACT)).toBe(true);
    // A broken checksum, a truncated one, lower case, a secret seed, an EVM address.
    expect(isStellarRecipient(`${MUXED.slice(0, -1)}A`)).toBe(false);
    expect(isStellarRecipient(MUXED.slice(0, 56))).toBe(false);
    expect(isStellarRecipient(MUXED.toLowerCase())).toBe(false);
    expect(isStellarRecipient(Keypair.random().secret())).toBe(false);
    expect(isStellarRecipient("0x1111111111111111111111111111111111111111")).toBe(false);
  });

  it("go into the hook as the whole 69-character M... text, which reads back unchanged", () => {
    const hook = Buffer.from(stellarForwardHook(MUXED));
    expect(hook.length).toBe(32 + 69);
    expect(hook.subarray(0, 28).equals(Buffer.alloc(28))).toBe(true);
    expect(hook.readUInt32BE(28)).toBe(69);
    expect(hook.subarray(32).toString("utf8")).toBe(MUXED);
  });

  it("survive a whole burn message: verifyMessage returns the M... address the hook names", () => {
    const real = parseMessage(REAL_MESSAGE);
    const head = REAL_MESSAGE.subarray(0, REAL_MESSAGE.length - real.hookData.length);
    const message = Buffer.concat([head, Buffer.from(stellarForwardHook(MUXED))]);
    expect(verifyMessage(message, { tokenMessenger: TOKEN_MESSENGER }).recipient).toBe(MUXED);
  });

  it("are checked for a trustline on the account they belong to", () => {
    expect(stellarAccountOf(MUXED)).toBe(RECIPIENT);
    expect(stellarAccountOf(RECIPIENT)).toBe(RECIPIENT);
    // A contract has no account and no trustline.
    expect(stellarAccountOf(CONTRACT)).toBeNull();
    expect(stellarAccountOf("nonsense")).toBeNull();
  });

  it("build an EVM burn the encoder accepts", () => {
    const r = stellarBurnRecipient(MUXED);
    expect(Buffer.from(r.hookData.slice(2), "hex").subarray(32).toString()).toBe(MUXED);
    expect(() =>
      encodeDepositForBurnWithHook({
        amount: 5_000_000n,
        destinationDomain: 27,
        recipient: r,
        burnToken: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        maxFee: 0n,
        minFinalityThreshold: 2000,
      }),
    ).not.toThrow();
  });
});

describe("parseMessage", () => {
  it("reads a real Sui to Stellar burn", () => {
    const p = parseMessage(REAL_MESSAGE);
    expect(p.sourceDomain).toBe(8);
    expect(p.destinationDomain).toBe(27);
    expect(p.amount).toBe(1_000_000n);
    expect(p.destinationCaller.equals(Buffer.alloc(32))).toBe(true);
    expect(`0x${p.mintRecipient.toString("hex")}`).toBe(forwarderAsSuiAddress());
  });

  it("refuses a message that is too short", () => {
    expect(() => parseMessage(REAL_MESSAGE.subarray(0, 100))).toThrow(/too short/);
  });
});

describe("verifyMessage", () => {
  it("accepts the real burn and returns the recipient from the hook", () => {
    const v = verifyMessage(REAL_MESSAGE, { tokenMessenger: TOKEN_MESSENGER });
    expect(v).toEqual({ amount: 1_000_000n, recipient: RECIPIENT, sourceDomain: 8 });
  });

  it("refuses a burn from another source chain", () => {
    expect(() => verifyMessage(tampered(7, 6), { tokenMessenger: TOKEN_MESSENGER })).toThrow(
      /from Sui/,
    );
  });

  it("refuses a burn aimed at another destination", () => {
    expect(() => verifyMessage(tampered(11, 5), { tokenMessenger: TOKEN_MESSENGER })).toThrow(
      /to Stellar/,
    );
  });

  it("refuses a message addressed to a different token messenger", () => {
    expect(() => verifyMessage(REAL_MESSAGE, { tokenMessenger: STELLAR_CCTP_FORWARDER })).toThrow(
      /token messenger/,
    );
  });

  it("refuses a burn that does not mint to our forwarder", () => {
    // Byte 148 + 36 is the first byte of the body's mintRecipient.
    expect(() =>
      verifyMessage(tampered(148 + 36, 0xff), { tokenMessenger: TOKEN_MESSENGER }),
    ).toThrow(/CctpForwarder/);
  });

  it("accepts a burn whose destinationCaller is the forwarder (every burn built since the fix)", () => {
    const v = verifyMessage(withCaller(forwarderBytes()), { tokenMessenger: TOKEN_MESSENGER });
    expect(v).toEqual({ amount: 1_000_000n, recipient: RECIPIENT, sourceDomain: 8 });
  });

  it("still accepts a zero destinationCaller, so burns made before the fix can be finished", () => {
    const v = verifyMessage(withCaller(Buffer.alloc(32)), { tokenMessenger: TOKEN_MESSENGER });
    expect(v.recipient).toBe(RECIPIENT);
  });

  it("refuses any other destinationCaller: mint_and_forward could not complete it", () => {
    expect(() =>
      verifyMessage(withCaller(Buffer.alloc(32, 0xab)), { tokenMessenger: TOKEN_MESSENGER }),
    ).toThrow(/destinationCaller/);
  });

  it("accepts another source chain once it is allowed, with the forwarder as caller", () => {
    // Byte 7 is the low byte of the source domain: 6 is Base.
    const fromBase = Buffer.from(withCaller(forwarderBytes()));
    fromBase[7] = 6;
    expect(() => verifyMessage(fromBase, { tokenMessenger: TOKEN_MESSENGER })).toThrow(
      "not a burn from Sui",
    );
    expect(() =>
      verifyMessage(fromBase, { tokenMessenger: TOKEN_MESSENGER, sources: [8, 3] }),
    ).toThrow("not a burn from an allowed chain");
    const v = verifyMessage(fromBase, { tokenMessenger: TOKEN_MESSENGER, sources: [8, 6] });
    expect(v).toEqual({ amount: 1_000_000n, recipient: RECIPIENT, sourceDomain: 6 });
  });

  it("keeps the open destinationCaller for Sui's old burns only", () => {
    const openFromBase = Buffer.from(withCaller(Buffer.alloc(32)));
    openFromBase[7] = 6;
    expect(() =>
      verifyMessage(openFromBase, { tokenMessenger: TOKEN_MESSENGER, sources: [6] }),
    ).toThrow(/destinationCaller/);
  });

  it("refuses a hook whose declared length is wrong", () => {
    // The hook's length field is the last byte before the address text: body offset 228 + 31.
    expect(() =>
      verifyMessage(tampered(148 + 228 + 31, 55), { tokenMessenger: TOKEN_MESSENGER }),
    ).toThrow(/length/);
  });

  it("refuses a hook that does not name a Stellar address", () => {
    expect(() =>
      verifyMessage(tampered(148 + 228 + 32, 0x58), { tokenMessenger: TOKEN_MESSENGER }),
    ).toThrow(/Stellar address/);
  });
});

describe("stellarBurnRecipient", () => {
  it("builds an EVM burn the relayer will complete: forwarder as recipient and caller, our hook", () => {
    const r = stellarBurnRecipient(RECIPIENT);
    expect(r.forwarder).toBe(`0x${forwarderBytes().toString("hex")}`);
    expect(Buffer.from(r.hookData.slice(2), "hex")).toEqual(
      Buffer.from(stellarForwardHook(RECIPIENT)),
    );
    // The encoder accepts it for Stellar and nowhere else.
    expect(() =>
      encodeDepositForBurnWithHook({
        amount: 5_000_000n,
        destinationDomain: 27,
        recipient: r,
        burnToken: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        maxFee: 0n,
        minFinalityThreshold: 2000,
      }),
    ).not.toThrow();
  });

  it("refuses anything that is not a Stellar account or contract", () => {
    expect(() => stellarBurnRecipient("0x1111111111111111111111111111111111111111")).toThrow();
  });
});

describe("verifyMessage on the arrival contract", () => {
  // A real testnet burn from Arc that asked for a deposit, completed by `arrive` on 21 Dec 2026
  // (transaction 9a4c41b04e0dc889b6d2004c6c25307fbac7058f30280d438f9459c536763556).
  const message = Buffer.from(
    "000000010000001a0000001b85297b7381cb3eb062cc5a16ae51b4a4d7fb79ff01602faee67d248bba2e1a030000000000000000000000008fe6b999dc680ccfdd5bf7eb0974218be2542daada6f9ee0786c812344d82817ef19b648b4af120f8bd10bf658e6b99eacff24b8f0c16a5193cd42a276168d2850dfc5f091aafa6bc578e5f6a57f549e6ba026a4000007d0000007d0000000010000000000000000000000003600000000000000000000000000000000000000f0c16a5193cd42a276168d2850dfc5f091aafa6bc578e5f6a57f549e6ba026a400000000000000000000000000000000000000000000000000000000001e848000000000000000000000000001db146715e79bef77a9e7725c4b96089cf0c7db0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000038474342334a584c4a524e58564b544c4c50524d4e4d463548504252454d514a4e545256454c4e4b365754453750454456454f4b4c57574242000000018c8bc93fd8818c4a0b745d5a6cdc23c911300240ca3eddeb921c3fc306e1fdfe0000000000000000000000000000000000000000000000000000000000018e70",
    "hex",
  );
  const arrivalContract = "CDYMC2SRSPGUFITWC2GSQUG7YXYJDKX2NPCXRZPWUV7VJHTLUATKJMPS";
  const opts = {
    tokenMessenger: "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP",
    sources: [26],
  };

  it("accepts it when the contract is named, though action bytes follow the address", () => {
    expect(verifyMessage(message, { ...opts, arrivalContract })).toEqual({
      amount: 2_000_000n,
      recipient: "GCB3JXLJRNXVKTLLPRMNMF5HPBREMQJNTRVELNK6WTE7PEDVEOKLWWBB",
      sourceDomain: 26,
      arrival: true,
    });
  });

  it("refuses it when the contract is not named, so nothing sends mint_and_forward for it", () => {
    expect(() => verifyMessage(message, opts)).toThrow(/does not mint to the CctpForwarder/);
  });

  it("refuses one that anyone could complete", () => {
    const open = Buffer.from(message);
    open.fill(0, 108, 140);
    expect(() => verifyMessage(open, { ...opts, arrivalContract })).toThrow(
      /destinationCaller is not the arrival contract/,
    );
  });
});
