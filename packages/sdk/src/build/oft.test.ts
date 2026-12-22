import { decodeFunctionData, parseAbi } from "viem";
import { describe, expect, it, vi } from "vitest";

// The Stellar end only has to say the recipient contract exists.
vi.mock("@stellar/stellar-sdk", async (importOriginal) => {
  const real = await importOriginal<typeof import("@stellar/stellar-sdk")>();
  class Server {
    getContractData = async () => ({});
  }
  return { ...real, rpc: { ...real.rpc, Server } };
});

const { buildEvmOftSend } = await import("./oft.js");

const SENDER = "0x1111111111111111111111111111111111111111";
const FEE_TO = "0x2222222222222222222222222222222222222222";
const RECIPIENT = "CBOWOLFSDM5PZXNFIVDMP5NZ7U2GSIHED6H6R446QOHF266XINKUMMF6";
const STELLAR = { rpcUrl: "http://unused", networkPassphrase: "unused" };

const abi = parseAbi([
  "struct SendParam { uint32 dstEid; bytes32 to; uint256 amountLD; uint256 minAmountLD; bytes extraOptions; bytes composeMsg; bytes oftCmd; }",
  "struct MessagingFee { uint256 nativeFee; uint256 lzTokenFee; }",
  "function send(SendParam p, MessagingFee fee, address refundAddress) payable",
  "function transfer(address, uint256)",
  "function approve(address, uint256)",
]);

type Read = { functionName: string; args: { amountLD: bigint }[] };

/** A chain that answers as the real contracts do, with the figures in `held`. */
function chain(held: { balance: bigint; allowance?: bigint; gas?: bigint }) {
  return {
    readContract: async ({ functionName, args }: Read) => {
      switch (functionName) {
        case "balanceOf":
          return held.balance;
        case "allowance":
          return held.allowance ?? 0n;
        case "quoteOFT": {
          const amountLD = args[0]?.amountLD ?? 0n;
          return [
            { minAmountLD: 1n, maxAmountLD: 10n ** 12n },
            [],
            { amountSentLD: amountLD, amountReceivedLD: amountLD },
          ];
        }
        case "quoteSend":
          return { nativeFee: 1000n, lzTokenFee: 0n };
        default:
          throw new Error(`unexpected read ${functionName}`);
      }
    },
    getBalance: async () => held.gas ?? 10n ** 18n,
  } as never;
}

const send = (over: Record<string, unknown> = {}) =>
  buildEvmOftSend({
    coin: "USDT0",
    from: "arbitrum",
    sender: SENDER,
    recipient: RECIPIENT,
    amount: 2_000_000n,
    client: chain({ balance: 10n ** 9n }),
    stellar: STELLAR,
    ...over,
  } as never);

describe("an EVM LayerZero send with Xebra's fee", () => {
  it("sends the amount less the fee, then pays the fee in the same coin", async () => {
    const built = await send({ fee: { to: FEE_TO, amount: 210_000n } });
    expect(built.steps.map((s) => s.id)).toEqual(["send", "fee"]);
    // The wallet is asked for 2.00 in all: 1.79 goes over LayerZero, 0.21 to Xebra.
    expect(built.amount).toBe(2_000_000n);
    const [sendStep, feeStep] = built.steps;
    const call = decodeFunctionData({ abi, data: (sendStep?.tx as { data: `0x${string}` }).data });
    expect(call.functionName).toBe("send");
    expect((call.args?.[0] as { amountLD: bigint }).amountLD).toBe(1_790_000n);
    const paid = decodeFunctionData({ abi, data: (feeStep?.tx as { data: `0x${string}` }).data });
    expect(paid.functionName).toBe("transfer");
    expect(paid.args).toEqual([FEE_TO, 210_000n]);
    // Only the send carries LayerZero's fee in the gas coin.
    expect((sendStep?.tx as { value: string }).value).toBe("1000");
    expect((feeStep?.tx as { value: string }).value).toBe("0");
  });

  it("adds no step without a fee, and sends the whole amount", async () => {
    const built = await send();
    expect(built.steps.map((s) => s.id)).toEqual(["send"]);
    const call = decodeFunctionData({
      abi,
      data: (built.steps[0]?.tx as { data: `0x${string}` }).data,
    });
    expect((call.args?.[0] as { amountLD: bigint }).amountLD).toBe(2_000_000n);
  });

  it("checks the wallet can cover the whole amount, fee included", async () => {
    await expect(
      send({ client: chain({ balance: 1_999_999n }), fee: { to: FEE_TO, amount: 210_000n } }),
    ).rejects.toMatchObject({ code: "insufficient_balance" });
  });

  it("refuses an amount that does not cover the fee, or a fee address that is not EVM", async () => {
    await expect(
      send({ amount: 10_000n, fee: { to: FEE_TO, amount: 10_000n } }),
    ).rejects.toMatchObject({
      code: "bad_amount",
    });
    await expect(
      send({
        fee: { to: "GATISXX6BZ6NC7IKQBY37CJD4SOZL3CYZJWXEDG6JVIY4WBS6KXJHN6Q", amount: 10_000n },
      }),
    ).rejects.toMatchObject({ code: "bad_recipient" });
  });

  it("approves the amount sent, not the fee, on a coin that needs approval", async () => {
    const built = await send({ from: "ethereum", fee: { to: FEE_TO, amount: 210_000n } });
    expect(built.steps.map((s) => s.id)).toEqual(["approve", "send", "fee"]);
    const approved = decodeFunctionData({
      abi,
      data: (built.steps[0]?.tx as { data: `0x${string}` }).data,
    });
    expect(approved.args?.[1]).toBe(1_790_000n);
  });
});
