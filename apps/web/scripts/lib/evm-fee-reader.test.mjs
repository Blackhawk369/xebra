import { isXebraTagged, withAttribution, xebraCodes } from "@xebra/sdk/core";
import { encodeAbiParameters, toEventSelector } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import { evmFeeTransfers } from "./chain-readers.mjs";

const USDC = `0x${"aa".repeat(20)}`;
const MESSENGER = `0x${"bb".repeat(20)}`;
const FEE = `0x${"cc".repeat(20)}`;
const PAYER = `0x${"dd".repeat(20)}`;
const chain = {
  id: "monad",
  rpcUrl: "https://rpc.test",
  usdcAddress: USDC,
  tokenMessengerAddress: MESSENGER,
  explorerUrl: "https://explorer.test",
};
const word = (a) => `0x${a.slice(2).padStart(64, "0")}`;
const DEPOSIT = toEventSelector(
  "DepositForBurn(address,uint256,address,bytes32,uint32,bytes32,bytes32,uint256,uint32,bytes)",
);
const isTagged = (data) => data === "0xtagged";

const feeLog = (block) => ({
  blockNumber: `0x${block.toString(16)}`,
  logIndex: "0x5",
  transactionHash: "0xfee",
  topics: ["0xtransfer", word(PAYER), word(FEE)],
  data: "0x3f7a0", // 260 000 units: 0.01 plus 0.01% of 2,500
});
const burnLog = (block) => ({
  blockNumber: `0x${block.toString(16)}`,
  logIndex: "0x1",
  transactionHash: "0xburn",
  topics: [DEPOSIT, word(USDC), word(PAYER), word("0x07d0")],
  data: encodeAbiParameters(
    ["uint256", "bytes32", "uint32", "bytes32", "bytes32", "uint256", "bytes"].map((type) => ({
      type,
    })),
    [2_499_740_000n, word(PAYER), 8, word(PAYER), word("0x00"), 0n, "0x"],
  ),
});

/** A chain of blocks one second apart, with a cap on each `eth_getLogs` range. */
function fakeRpc({ latest, fee, burn, cap = 2_000, failFrom, input = "0xtagged" }) {
  const calls = { logs: [] };
  vi.stubGlobal("fetch", async (_url, init) => {
    const { method, params } = JSON.parse(init.body);
    const answer = (result) => ({ status: 200, json: async () => ({ result }) });
    const error = (message) => ({ status: 200, json: async () => ({ error: { message } }) });
    if (method === "eth_blockNumber") return answer(`0x${latest.toString(16)}`);
    if (method === "eth_getBlockByNumber") return answer({ timestamp: params[0] });
    if (method === "eth_getTransactionByHash") return answer({ input });
    const [{ address, fromBlock, toBlock }] = params;
    const [from, to] = [Number(fromBlock), Number(toBlock)];
    if (to - from + 1 > cap) return error(`eth_getLogs is limited to a ${cap} range`);
    if (failFrom !== undefined && to >= failFrom) return error("node is down");
    const log = address === MESSENGER ? burn : fee;
    if (address === USDC) calls.logs.push([from, to]);
    return answer(
      log && Number(log.blockNumber) >= from && Number(log.blockNumber) <= to ? [log] : [],
    );
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("EVM fee payments", () => {
  it("joins a fee to its burn: amount, destination and the burn's link", async () => {
    fakeRpc({ latest: 10_000, fee: feeLog(9_050), burn: burnLog(9_040) });
    const { found, cursor, behind } = await evmFeeTransfers(chain, [FEE], 9_000n, isTagged, {
      pause: 0,
    });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      sourceTx: "0xburn",
      feeTx: "0xfee",
      amount: 2499.74,
      domain: 8,
      xebraFee: 0.26,
    });
    expect(cursor).toBe(10_001n);
    expect(behind).toBeUndefined();
  });

  it("joins by the exact fee when a wallet's wrapper hides the tag", async () => {
    fakeRpc({ latest: 10_000, fee: feeLog(9_050), burn: burnLog(9_040), input: "0xcef6d209" });
    const { found } = await evmFeeTransfers(chain, [FEE], 9_000n, isTagged, { pause: 0 });
    expect(found[0]).toMatchObject({ sourceTx: "0xburn", amount: 2499.74, tagged: false });
  });

  it("records the fee rule its tag names, at the end of the call or wrapped inside it (#297)", async () => {
    const fee = withAttribution("0xa9059cbb", xebraCodes("rebalance-capped"));
    for (const input of [fee, `0x34fcd5be${fee.slice(2)}${"00".repeat(20)}`]) {
      fakeRpc({ latest: 10_000, fee: feeLog(9_050), burn: burnLog(9_040), input });
      const { found } = await evmFeeTransfers(chain, [FEE], 9_000n, isXebraTagged, { pause: 0 });
      expect(found[0]).toMatchObject({ tagged: true, feeRule: "rebalance-capped" });
    }
  });

  it("records no rule for a tag from before #297", async () => {
    const input = withAttribution("0xa9059cbb", xebraCodes());
    fakeRpc({ latest: 10_000, fee: feeLog(9_050), burn: burnLog(9_040), input });
    const { found } = await evmFeeTransfers(chain, [FEE], 9_000n, isXebraTagged, { pause: 0 });
    expect(found[0]?.tagged).toBe(true);
    expect(found[0]).not.toHaveProperty("feeRule");
  });

  it("does not join an untagged payment that is not the fee for the burn", async () => {
    const odd = { ...feeLog(9_050), data: "0x1" };
    fakeRpc({ latest: 10_000, fee: odd, burn: burnLog(9_040), input: "0xcef6d209" });
    const { found } = await evmFeeTransfers(chain, [FEE], 9_000n, isTagged, { pause: 0 });
    expect(found[0]).toMatchObject({ sourceTx: "0xfee", amount: null });
  });

  it("leaves a payment with no burn before it as a bare payment", async () => {
    fakeRpc({ latest: 10_000, fee: feeLog(9_050), burn: null });
    const { found } = await evmFeeTransfers(chain, [FEE], 9_000n, isTagged, { pause: 0 });
    expect(found[0]).toMatchObject({ sourceTx: "0xfee", amount: null, domain: null });
  });

  it("narrows to the range an endpoint serves, without skipping blocks", async () => {
    const calls = fakeRpc({ latest: 1_999, cap: 100 });
    const { cursor } = await evmFeeTransfers(chain, [FEE], 1_000n, isTagged, { pause: 0 });
    expect(cursor).toBe(2_000n);
    const sorted = calls.logs.sort((x, y) => x[0] - y[0]);
    expect(sorted[0][0]).toBe(1_000);
    sorted.slice(1).forEach(([from], i) => expect(from).toBeLessThanOrEqual(sorted[i][1] + 1));
  });

  it("keeps its progress when it fails part way, and says where it stopped", async () => {
    fakeRpc({ latest: 20_000, failFrom: 6_000 });
    const { cursor, behind } = await evmFeeTransfers(chain, [FEE], 0n, isTagged, { pause: 0 });
    expect(cursor).toBe(6_000n);
    expect(behind).toContain("node is down");
  });

  it("stops when its time is up and keeps the cursor", async () => {
    fakeRpc({ latest: 1_000_000 });
    const { cursor, behind } = await evmFeeTransfers(chain, [FEE], 5n, isTagged, { until: 0 });
    expect(cursor).toBe(5n);
    expect(behind).toContain("out of time");
  });

  it("throws when nothing could be read, so the old cursor stands", async () => {
    fakeRpc({ latest: 20_000, failFrom: 0 });
    await expect(evmFeeTransfers(chain, [FEE], 0n, isTagged, { pause: 0 })).rejects.toThrow(
      "node is down",
    );
  });
});
