import { xdr } from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CCTP_MESSAGE_MIN_BYTES,
  STELLAR_RELAYERS,
  STELLAR_WRAPPER,
  STELLAR_WRAPPER_V1,
  parseCctpMessage,
  stellarRelayedTransfers,
  stellarRow,
} from "./chain-readers.mjs";

/**
 * A real CCTP v2 message from mainnet: Monad (domain 15) to Stellar (27), 2,499.74 USDC, minted by Xebra's
 * relayer with `mint_and_forward` on 4 Dec 2026. Copied from the transaction's arguments:
 * https://stellar.expert/explorer/public/tx/96fceeaede5d6106622a545dd0812d6c242eaa75332f74b65118d28bdc5961f0
 */
const MAINNET_TX = "96fceeaede5d6106622a545dd0812d6c242eaa75332f74b65118d28bdc5961f0";
const MAINNET_MESSAGE = Buffer.from(
  [
    "000000010000000f0000001b0d30244248f961f3fe373c774791087bc68a5138",
    "3756f1c9eba8af082e3714c200000000000000000000000028b5a0e9c621a5ba",
    "daa536219b3a228c8168cf5d09a3773ffd1ff361f8315d629adf17d3e4730fd0",
    "0a6900715431ed4b142aded272bd20ff2f8281801bb05b7c29179026933256fa",
    "bafeb13e94efd8ddbcfcf291000007d0000007d0000000010000000000000000",
    "00000000754704bc059f8c67012fed69bc8a327a5aafb60372bd20ff2f828180",
    "1bb05b7c29179026933256fabafeb13e94efd8ddbcfcf2910000000000000000",
    "000000000000000000000000000000000000000094ff01600000000000000000",
    "000000004786d9b21d9fdab3d02634d3390232a42145d0370000000000000000",
    "0000000000000000000000000000000000000000000000000000000000000000",
    "0000000000000000000000000000000000000000000000000000000000000000",
    "0000000000000000000000000000000000000000000000000000000000000000",
    "0000000000000000000000000000000000000000000000384741453642455645",
    "4136494834484c544755334145475a5a57534c4e4343574c4b4434474c4e3258",
    "484c5846464e46423234434f57554a59",
  ].join(""),
  "hex",
);

describe("parseCctpMessage", () => {
  it("reads a real mainnet message", () => {
    expect(MAINNET_MESSAGE).toHaveLength(464);
    expect(parseCctpMessage(MAINNET_MESSAGE)).toEqual({
      sourceDomain: 15,
      destinationDomain: 27,
      nonce: "0x0d30244248f961f3fe373c774791087bc68a51383756f1c9eba8af082e3714c2",
      amount: 2_499_740_000n,
      messageSender: "0x0000000000000000000000004786d9b21d9fdab3d02634d3390232a42145d037",
      feeExecuted: 0n,
    });
  });

  it("needs the header and the body up to the end of messageSender", () => {
    expect(CCTP_MESSAGE_MIN_BYTES).toBe(280);
    expect(parseCctpMessage(MAINNET_MESSAGE.subarray(0, 280))).toMatchObject({
      amount: 2_499_740_000n,
      messageSender: "0x0000000000000000000000004786d9b21d9fdab3d02634d3390232a42145d037",
      feeExecuted: 0n,
    });
  });

  it.each([0, 12, 148, 216, 217, 248, 279])("refuses a %i-byte message", (length) => {
    // Under 217 bytes the fixed offsets throw; from 217 to 279 they return a wrong amount or an
    // empty sender, which would go into the public record.
    expect(parseCctpMessage(MAINNET_MESSAGE.subarray(0, length))).toBeNull();
  });
});

describe("stellarRow", () => {
  const AT = "2026-12-04T08:50:34Z";
  const event = {
    transfer_id: Buffer.alloc(32, 0x11),
    user: "GBUSER",
    seq: 42n,
    destination_domain: 6,
    mint_recipient: Buffer.alloc(32, 0x22),
    amount: 100_000_000n, // 10 USDC at Stellar's 7 decimals
  };

  it("splits the v2 event's fee into Xebra's take and Circle's forward fee", () => {
    const row = stellarRow(
      {
        ...event,
        recipient_owner: Buffer.alloc(32, 0x33),
        wrapper_take: 100_000n,
        forward_fee: 2_500_000n,
      },
      "abc",
      AT,
    );
    expect(row).toEqual({
      id: `stellar:0x${"11".repeat(32)}`,
      source: "stellar",
      proof: "contract",
      sourceTx: "abc",
      sourceTxUrl: "https://stellar.expert/explorer/public/tx/abc",
      at: "2026-12-04T08:50:34.000Z",
      sender: "GBUSER",
      contract: STELLAR_WRAPPER,
      seq: 42,
      domain: 6,
      mintRecipient: `0x${"22".repeat(32)}`,
      recipientOwner: `0x${"33".repeat(32)}`,
      amount: 10,
      xebraFee: 0.01,
      circleFee: 0.25,
    });
  });

  it("counts the whole v1 fee as Xebra's, with no Circle fee", () => {
    const row = stellarRow({ ...event, fee: 120_000n }, "abc", AT);
    expect(row).toMatchObject({
      contract: STELLAR_WRAPPER_V1,
      recipientOwner: null,
      amount: 10,
      xebraFee: 0.012,
      circleFee: null,
    });
  });
});

describe("stellarRelayedTransfers", () => {
  afterEach(() => vi.unstubAllGlobals());

  const mint = (txHash, bytes, pagingToken) => ({
    type: "invoke_host_function",
    transaction_successful: true,
    transaction_hash: txHash,
    created_at: "2026-12-04T08:50:34Z",
    paging_token: pagingToken,
    parameters: [
      { type: "Address", value: "" },
      { type: "Sym", value: xdr.ScVal.scvSymbol("mint_and_forward").toXDR("base64") },
      { type: "Bytes", value: xdr.ScVal.scvBytes(bytes).toXDR("base64") },
    ],
  });

  it("skips and reports a message too short to read, and keeps reading past it", async () => {
    const [relayer, other] = STELLAR_RELAYERS;
    const ops = {
      [relayer]: [
        mint("short", MAINNET_MESSAGE.subarray(0, 279), "1"),
        mint(MAINNET_TX, MAINNET_MESSAGE, "2"),
      ],
      [other]: [],
    };
    vi.stubGlobal("fetch", async (url) => {
      const account = String(url).match(/accounts\/(G[A-Z0-9]+)\//)[1];
      return {
        status: 200,
        ok: true,
        json: async () => ({ _embedded: { records: ops[account] } }),
      };
    });
    const warn = vi.fn();

    const { found, cursor } = await stellarRelayedTransfers({}, { warn });

    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0]).toContain("short");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      id: `stellar-mint:${MAINNET_TX}`,
      source: "monad",
      proof: "relayed",
      domain: 27,
      amount: 2_499.74,
      circleFee: 0,
    });
    // The cursor moves past the skipped message, so the next run does not stop on it again.
    expect(cursor[relayer]).toBe("2");
  });
});
