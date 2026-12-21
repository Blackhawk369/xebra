import { Account, MuxedAccount } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { looksLikePaymentLink, readPaymentLink } from "./payment-link";
import { USDC_MINT_MAINNET } from "./solana-recipient";
import { STELLAR_USDC } from "./stellar-can-hold";
import { MEMO_TEXT_REFUSED, memoLeftBehind } from "./stellar-memo";
import { readStellarRecipient } from "./stellar-recipient";

const G = "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI";
const M = new MuxedAccount(new Account(G, "0"), "77").accountId();
const M_1234 = new MuxedAccount(new Account(G, "0"), "1234").accountId();
// Ethereum's USDC (the token), and two wallets.
const TOKEN = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const WALLET = "0x8e23ee67d1332ad560396262c48ffbb01f93d052";
const ATTACKER = "0x1111111111111111111111111111111111111111";
const CIRCLE_MESSENGER = "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d";
const BURN = "0x000000000000000000000000000000000000dEaD";
const SOL = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

const ok = (input: string) => {
  const r = readPaymentLink(input);
  if (!r.ok) throw new Error(`expected a link: ${r.error}`);
  return r;
};
const error = (input: string) => {
  const r = readPaymentLink(input);
  if (r.ok) throw new Error(`expected a refusal, got ${r.address}`);
  return r.error;
};

describe("looksLikePaymentLink", () => {
  it("is true for the three schemes, in any case, and false for everything else", () => {
    expect(looksLikePaymentLink(`web+stellar:pay?destination=${G}`)).toBe(true);
    expect(looksLikePaymentLink(`  ETHEREUM:${WALLET}`)).toBe(true);
    expect(looksLikePaymentLink(`Solana:${SOL}`)).toBe(true);
    expect(looksLikePaymentLink(G)).toBe(false);
    expect(looksLikePaymentLink(WALLET)).toBe(false);
    expect(looksLikePaymentLink("https://example.com/ethereum:0x")).toBe(false);
    expect(looksLikePaymentLink("bitcoin:bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh")).toBe(false);
    expect(looksLikePaymentLink("")).toBe(false);
  });
});

describe("SEP-7 (Stellar)", () => {
  it("reads the destination as the address", () => {
    expect(ok(`web+stellar:pay?destination=${G}`)).toEqual({
      ok: true,
      scheme: "stellar",
      address: G,
      notes: [],
    });
  });

  it("takes an exchange deposit address (M...) as it is", () => {
    expect(ok(`web+stellar:pay?destination=${M}`).address).toBe(M);
  });

  it("carries a MEMO_ID memo in the M address for that account, and says so", () => {
    const r = ok(`web+stellar:pay?destination=${G}&memo=1234&memo_type=MEMO_ID`);
    expect(r.address).toBe(M_1234);
    expect(r.memo).toEqual({ base: G, id: "1234" });
    expect(readStellarRecipient(r.address)).toMatchObject({ account: G, id: "1234" });
    expect(r.notes).toEqual(["The memo 1234 from the link is carried in this address."]);
  });

  it("takes the largest memo ID and refuses one past it", () => {
    const max = ok(`web+stellar:pay?destination=${G}&memo=18446744073709551615&memo_type=MEMO_ID`);
    expect(readStellarRecipient(max.address)?.id).toBe("18446744073709551615");
    expect(
      error(`web+stellar:pay?destination=${G}&memo=18446744073709551616&memo_type=MEMO_ID`),
    ).toMatch(/longer than a memo ID/);
  });

  it("refuses a text memo, which is the spec's default type, the way a typed one is refused", () => {
    expect(error(`web+stellar:pay?destination=${G}&memo=hello`)).toBe(MEMO_TEXT_REFUSED);
    expect(error(`web+stellar:pay?destination=${G}&memo=hello&memo_type=MEMO_TEXT`)).toBe(
      MEMO_TEXT_REFUSED,
    );
  });

  it("does not take a number as an ID unless the link says it is one", () => {
    expect(error(`web+stellar:pay?destination=${G}&memo=1234`)).toBe(MEMO_TEXT_REFUSED);
    expect(error(`web+stellar:pay?destination=${G}&memo=1234&memo_type=MEMO_TEXT`)).toBe(
      MEMO_TEXT_REFUSED,
    );
  });

  it("refuses hash and return memos", () => {
    for (const type of ["MEMO_HASH", "MEMO_RETURN", "memo_id", "nonsense"]) {
      expect(error(`web+stellar:pay?destination=${G}&memo=MTIz&memo_type=${type}`)).toBe(
        MEMO_TEXT_REFUSED,
      );
    }
  });

  it("refuses a memo ID that is not a plain number", () => {
    for (const memo of ["12a", "-1", "1.5", "0x10", "1e3", "1%202"]) {
      expect(error(`web+stellar:pay?destination=${G}&memo=${memo}&memo_type=MEMO_ID`)).not.toBe("");
    }
  });

  it("refuses a memo next to an address that already carries one: the ids would stack", () => {
    expect(error(`web+stellar:pay?destination=${M}&memo=1&memo_type=MEMO_ID`)).toMatch(
      /already carries one/,
    );
  });

  it("keeps the amount and asset out of the field and says what they were", () => {
    const usdc = ok(
      `web+stellar:pay?destination=${G}&amount=25.5&asset_code=USDC&asset_issuer=${STELLAR_USDC.mainnet.issuer}`,
    );
    expect(usdc.address).toBe(G);
    expect(usdc.notes).toEqual(["The link asks for 25.5 USDC. Enter the amount yourself."]);
    expect(ok(`web+stellar:pay?destination=${G}&amount=120`).notes).toEqual([
      "The link asks for 120 XLM, not USDC. Enter the amount yourself.",
    ]);
    expect(
      ok(`web+stellar:pay?destination=${G}&amount=3&asset_code=EURC&asset_issuer=${G}`).notes,
    ).toEqual(["The link asks for 3 EURC, not USDC. Enter the amount yourself."]);
    // A USDC of another issuer is not Circle's.
    expect(
      ok(`web+stellar:pay?destination=${G}&amount=3&asset_code=USDC&asset_issuer=${G}`).notes[0],
    ).toContain("not USDC");
  });

  it("ignores what it has no use for and does not repeat a signature as anyone's identity", () => {
    const r = ok(
      `web+stellar:pay?destination=${G}&msg=pay%20me&origin_domain=bank.example&signature=abc%3D&callback=url%3Ahttps%3A%2F%2Fevil.example`,
    );
    expect(r).toEqual({ ok: true, scheme: "stellar", address: G, notes: [] });
  });

  it("is not a payment unless it is the pay operation", () => {
    expect(error("web+stellar:tx?xdr=AAAA&callback=url%3Ahttps%3A%2F%2Fx.example")).toMatch(
      /not a payment link/,
    );
    expect(error("web+stellar:pay")).toMatch(/no recipient/);
    expect(error(`web+stellar:payment?destination=${G}`)).toMatch(/not a payment link/);
  });

  it("refuses a recipient that is not an account address", () => {
    for (const d of [
      "alice*example.com",
      "SBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI",
      "CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL",
      G.slice(0, -1),
      WALLET,
    ]) {
      expect(error(`web+stellar:pay?destination=${d}`)).toMatch(/not a Stellar account/);
    }
    expect(error("web+stellar:pay?destination=")).toMatch(/no recipient/);
  });

  it("refuses a link that names two recipients, two memos or two amounts", () => {
    expect(error(`web+stellar:pay?destination=${G}&destination=${G}`)).toMatch(/more than one/);
    expect(error(`web+stellar:pay?destination=${G}&memo=1&memo=2&memo_type=MEMO_ID`)).toMatch(
      /twice/,
    );
    expect(error(`web+stellar:pay?destination=${G}&amount=1&amount=2`)).toMatch(/twice/);
  });
});

describe("EIP-681 (EVM)", () => {
  it("reads the target of a plain link as the recipient", () => {
    expect(ok(`ethereum:${WALLET}`)).toEqual({
      ok: true,
      scheme: "evm",
      address: WALLET,
      notes: [],
    });
    expect(ok(`ethereum:pay-${WALLET}`).address).toBe(WALLET);
  });

  it("says the amount and chain in a plain link, and applies neither", () => {
    const r = ok(`ethereum:${WALLET}@1?value=1e18`);
    expect(r.address).toBe(WALLET);
    expect(r.notes).toEqual([
      "The link asks for 1e18 of the chain's own coin, not USDC. Enter the amount yourself.",
      "The link is for Ethereum. Check that is where you are sending.",
    ]);
  });

  it("names a chain it does not know by its number", () => {
    expect(ok(`ethereum:${WALLET}@424242`).notes).toEqual([
      "The link is for chain 424242. Check that is where you are sending.",
    ]);
  });

  it("in a token transfer, the recipient is the address parameter and never the token", () => {
    const r = ok(`ethereum:${TOKEN}@1/transfer?address=${WALLET}&uint256=100`);
    expect(r.address).toBe(WALLET);
    expect(r.address).not.toBe(TOKEN);
    expect(r.notes).toEqual([
      "The link names the token contract 0xA0b86991…. Check it is USDC.",
      "The link asks for 100 in the token's smallest unit. Enter the amount yourself.",
      "The link is for Ethereum. Check that is where you are sending.",
    ]);
  });

  it("refuses a transfer whose only address is the token, on a chain with rules or not", () => {
    for (const chain of ["", "@1", "@42161", "@11155111", "@999999"]) {
      expect(error(`ethereum:${TOKEN}${chain}/transfer?uint256=100`)).toMatch(
        /no recipient to use/,
      );
    }
    expect(error(`ethereum:${TOKEN}@1/transfer`)).toMatch(/no recipient to use/);
    expect(error(`ethereum:${TOKEN}@1/transfer?address=&uint256=1`)).toMatch(/not a 0x address/);
  });

  it("refuses every function but transfer, before it reads any address", () => {
    expect(error(`ethereum:${TOKEN}@1/approve?address=${ATTACKER}&uint256=1`)).toMatch(
      /asks the wallet to approve/,
    );
    expect(error(`ethereum:${TOKEN}@1/transferFrom?address=${ATTACKER}&uint256=1`)).toMatch(
      /transferFrom/,
    );
    expect(error(`ethereum:${TOKEN}@1/Transfer?address=${WALLET}`)).toMatch(/Transfer/);
    expect(error(`ethereum:${TOKEN}@1/transfer/approve?address=${WALLET}`)).toMatch(/not to send/);
    expect(error(`ethereum:${TOKEN}@1/?address=${WALLET}`)).not.toBe("");
  });

  it("refuses an address parameter on a link that is not a token transfer", () => {
    expect(error(`ethereum:${WALLET}@1?address=${ATTACKER}`)).toMatch(/more than one/);
    expect(error(`ethereum:${TOKEN}@1/?address=${WALLET}`)).toMatch(/not a payment link/);
    expect(error(`ethereum:${TOKEN}/`)).toMatch(/not a payment link/);
  });

  it("holds a recipient on a chain it knows to that chain's rules", () => {
    // Ethereum's own USDC contract, Circle's TokenMessenger, a burn address, the zero address.
    expect(error(`ethereum:${TOKEN}@1`)).toMatch(/USDC token contract/);
    expect(error(`ethereum:${CIRCLE_MESSENGER}@1`)).toMatch(/TokenMessenger/);
    expect(error(`ethereum:${BURN}@1`)).toMatch(/system or burn/);
    expect(error(`ethereum:0x${"0".repeat(40)}@8453`)).toMatch(/zero address/);
    expect(error(`ethereum:${TOKEN}@1/transfer?address=${TOKEN}&uint256=1`)).toMatch(
      /USDC token contract/,
    );
    // The same address is no contract of Circle's on a chain it does not know: the form's own
    // check, for the chain it sends to, is what decides there.
    expect(ok(`ethereum:${TOKEN}@999999`).address).toBe(TOKEN);
    expect(ok(`ethereum:${TOKEN}`).address).toBe(TOKEN);
  });

  it("refuses two recipients in a transfer", () => {
    expect(error(`ethereum:${TOKEN}@1/transfer?address=${WALLET}&address=${ATTACKER}`)).toMatch(
      /more than one/,
    );
  });

  it("reads the decoded link, so an escaped separator is not a second address", () => {
    // `%40` is `@` and `%2F` is `/`: both are read as what they are.
    expect(ok(`ethereum:${WALLET}%401`).notes[0]).toContain("Ethereum");
    expect(error(`ethereum:${TOKEN}%401%2Fapprove?address=${ATTACKER}`)).toMatch(/approve/);
    expect(error(`ethereum:${TOKEN}%401%2Ftransfer?uint256=1`)).toMatch(/no recipient/);
    expect(error(`ethereum:%30x${WALLET.slice(2)}%2540`)).not.toBe("");
    expect(error("ethereum:0x%ZZ")).toMatch(/not a payment link/);
  });

  it("keeps the case of the address, so a mixed-case checksum still means something", () => {
    expect(ok(`ETHEREUM:${TOKEN}`).address).toBe(TOKEN);
    expect(ok(`ethereum:${TOKEN.toUpperCase().replace("0X", "0x")}`).address).toBe(
      TOKEN.toUpperCase().replace("0X", "0x"),
    );
  });

  it("refuses names and malformed addresses", () => {
    expect(error("ethereum:vitalik.eth")).toMatch(/ENS/);
    expect(error("ethereum:vitalik.eth@1/transfer?address=vitalik.eth")).toMatch(/ENS/);
    expect(error(`ethereum:${WALLET}0`)).toMatch(/not a 0x address/);
    expect(error(`ethereum:${WALLET.slice(0, -1)}`)).toMatch(/not a 0x address/);
    expect(error(`ethereum:0x${"g".repeat(40)}`)).toMatch(/not a 0x address/);
    expect(error("ethereum:")).toMatch(/not a 0x address/);
    expect(error(`ethereum:${WALLET}@one`)).toMatch(/not a payment link/);
    expect(error(`ethereum:${TOKEN}@1/transfer?address=vitalik.eth`)).toMatch(/not a 0x address/);
  });
});

describe("Solana Pay", () => {
  it("reads the path as the recipient and keeps its case", () => {
    expect(ok(`solana:${SOL}`)).toEqual({ ok: true, scheme: "solana", address: SOL, notes: [] });
    expect(ok(`SOLANA:${SOL}`).address).toBe(SOL);
  });

  it("accepts Circle's USDC mint, shows the amount and applies nothing", () => {
    const r = ok(`solana:${SOL}?amount=1.5&spl-token=${USDC_MINT_MAINNET}&label=Shop&message=Hi`);
    expect(r.address).toBe(SOL);
    expect(r.notes).toEqual(["The link asks for 1.5 USDC. Enter the amount yourself."]);
  });

  it("refuses any other token, and the same mint in the wrong case", () => {
    const wrappedSol = "So11111111111111111111111111111111111111112";
    expect(error(`solana:${SOL}?spl-token=${wrappedSol}`)).toMatch(/other than USDC/);
    expect(error(`solana:${SOL}?spl-token=${USDC_MINT_MAINNET.toLowerCase()}`)).toMatch(
      /other than USDC/,
    );
    expect(error(`solana:${SOL}?spl-token=${SOL}&amount=1`)).toMatch(/other than USDC/);
  });

  it("says a link with no token asks for SOL", () => {
    expect(ok(`solana:${SOL}?amount=2`).notes).toEqual([
      "The link asks for 2 SOL, not USDC. Enter the amount yourself.",
    ]);
  });

  it("shows a memo it cannot route, cut short", () => {
    expect(ok(`solana:${SOL}?memo=order-17`).notes).toEqual([
      "The link has a memo (order-17) that Xebra cannot attach on Solana.",
    ]);
    expect(ok(`solana:${SOL}?memo=${"x".repeat(100)}`).notes[0]).toContain(`${"x".repeat(40)}…`);
  });

  it("refuses a link with no recipient or one that is not an address", () => {
    expect(error("solana:?amount=1")).toMatch(/no recipient/);
    expect(error("solana:")).toMatch(/no recipient/);
    expect(error(`solana:${SOL}0`)).toMatch(/not a Solana address/);
    expect(error(`solana:${SOL.slice(0, 31)}`)).toMatch(/not a Solana address/);
    expect(error(`solana:${SOL}${SOL}`)).toMatch(/not a Solana address/);
    expect(error("solana:0OIl")).toMatch(/not a Solana address/);
    expect(error(`solana:${WALLET}`)).toMatch(/not a Solana address/);
    expect(error("solana:%39WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM")).toMatch(
      /not a Solana address/,
    );
    expect(error(`solana://${SOL}`)).toMatch(/not a Solana address/);
  });

  it("refuses a link that names a token or an amount twice", () => {
    expect(error(`solana:${SOL}?spl-token=${USDC_MINT_MAINNET}&spl-token=${SOL}`)).toMatch(/twice/);
    expect(error(`solana:${SOL}?amount=1&amount=2`)).toMatch(/twice/);
  });
});

describe("hostile links", () => {
  it("refuses hidden and direction-changing characters, raw or escaped", () => {
    for (const bad of ["\u202e", "\u200b", "\u2066", "\ufeff", "\u0007", "\u0085", "\u00ad"]) {
      expect(error(`ethereum:${WALLET.slice(0, 12)}${bad}${WALLET.slice(12)}`)).toMatch(
        /hidden characters/,
      );
      expect(error(`solana:${SOL}?memo=a${bad}b`)).toMatch(/hidden characters/);
      expect(error(`web+stellar:pay?destination=${G.slice(0, 9)}${bad}${G.slice(9)}`)).toMatch(
        /hidden characters/,
      );
      const escaped = encodeURIComponent(bad);
      expect(error(`solana:${SOL}?memo=a${escaped}b`)).toMatch(/hidden characters/);
    }
  });

  it("refuses a hidden character even when a broken escape stops the link being decoded", () => {
    expect(error(`solana:${SOL}?memo=%ZZ\u202e`)).toMatch(/hidden characters/);
    expect(error(`ethereum:${WALLET}?value=%E0%A4%A\u200b`)).toMatch(/hidden characters/);
  });

  it("refuses anything that is not one of the three schemes", () => {
    for (const bad of [
      "",
      "   ",
      "javascript:alert(1)",
      "https://xebra.exchange/send",
      "bitcoin:bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh",
      `stellar:pay?destination=${G}`,
      "web+stellar",
      `x ethereum:${WALLET}`,
      `ethereum${WALLET}`,
    ]) {
      expect(error(bad)).toMatch(/not a payment link/);
    }
  });

  it("refuses a very long link before reading it", () => {
    expect(error(`solana:${SOL}?memo=${"a".repeat(3000)}`)).toMatch(/not a payment link/);
  });

  it("reads what comes after a # as nothing at all", () => {
    expect(ok(`ethereum:${WALLET}#${ATTACKER}`).address).toBe(WALLET);
    expect(ok(`solana:${SOL}?amount=1#spl-token=bad`).notes[0]).toContain("SOL");
  });

  it("cannot be talked into a different address by the other parameters", () => {
    // Parameters that look like recipients, in a link that is not a token transfer.
    expect(ok(`ethereum:${WALLET}@1?to=${ATTACKER}&recipient=${ATTACKER}`).address).toBe(WALLET);
    expect(ok(`web+stellar:pay?destination=${G}&to=${M}&account=${M}&source=${M}`).address).toBe(G);
    expect(ok(`solana:${SOL}?recipient=${USDC_MINT_MAINNET}&reference=${SOL}`).address).toBe(SOL);
  });

  it("shows no more than a short stretch of anything the link says", () => {
    const long = "9".repeat(5000);
    expect(ok(`solana:${SOL}?amount=${long.slice(0, 1500)}`).notes[0]?.length).toBeLessThan(120);
    expect(ok(`ethereum:${WALLET}?value=${long.slice(0, 1500)}`).notes[0]?.length).toBeLessThan(
      140,
    );
  });
});

describe("links that would lose part of themselves", () => {
  const pay = `web+stellar:pay?destination=${G}`;

  it("refuses a link copied with &amp; in place of &", () => {
    expect(error(`${pay}&amp;memo=1234&amp;memo_type=MEMO_ID`)).toMatch(/&amp;/);
    expect(error(`solana:${SOL}?amount=1&amp;spl-token=${USDC_MINT_MAINNET}`)).toMatch(/&amp;/);
  });

  it("refuses a Stellar link with a # in it, which would cut off the memo", () => {
    expect(error(`${pay}&msg=Invoice#42&memo=1234&memo_type=MEMO_ID`)).toMatch(/#/);
    expect(error(`${pay}&memo_type=MEMO_ID&memo=12#34`)).toMatch(/#/);
  });

  it("refuses a memo type with no memo", () => {
    expect(error(`${pay}&memo_type=MEMO_ID`)).toMatch(/does not include one/);
    expect(error(`${pay}&memo=&memo_type=MEMO_ID`)).toMatch(/does not include one/);
  });

  it("says a Solana Pay reference is not attached", () => {
    expect(ok(`solana:${SOL}?reference=${SOL}&reference=${SOL}`).notes).toEqual([
      expect.stringMatching(/reference that Xebra does not attach/),
    ]);
  });
});

describe("memoLeftBehind", () => {
  it("is true only for a memo ID shown beside the plain account", () => {
    expect(memoLeftBehind(G, G, "1234")).toBe(true);
    expect(memoLeftBehind(M_1234, G, "1234")).toBe(false);
    expect(memoLeftBehind(G, G, "")).toBe(false);
    // A text memo holds Next with its own reason, so it stays in the box.
    expect(memoLeftBehind(G, G, "order seven")).toBe(false);
    expect(memoLeftBehind("", null, "1234")).toBe(false);
  });
});
