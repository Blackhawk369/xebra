// Re-reads every LayerZero OFT in the registry from mainnet and fails if any differs. Read only.
//   pnpm --filter @xebra/sdk oft:verify
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import * as sdk from "@stellar/stellar-sdk";
import { http, createPublicClient, getAddress, parseAbi } from "viem";
import { EVM_CHAINS, LZ_EIDS, OFT_DEPLOYMENTS } from "../dist/core/index.js";

setDefaultAutoSelectFamilyAttemptTimeout(3_000);
const server = new sdk.rpc.Server(process.env.SOROBAN_RPC_URL || "https://mainnet.sorobanrpc.com");

async function stellar(contract, method, ...args) {
  const source = new sdk.Account(sdk.Keypair.random().publicKey(), "0");
  const tx = new sdk.TransactionBuilder(source, {
    fee: "100",
    networkPassphrase: sdk.Networks.PUBLIC,
  })
    .addOperation(new sdk.Contract(contract).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (sdk.rpc.Api.isSimulationError(sim)) throw new Error(`${method}: ${sim.error.split("\n")[0]}`);
  return sdk.scValToNative(sim.result.retval);
}

// Chains the app has no other route to, so no entry in EVM_CHAINS: public RPCs to read them with.
const RPC = {
  mantle: "https://rpc.mantle.xyz",
  berachain: "https://berachain-rpc.publicnode.com",
  flare: "https://rpc.ankr.com/flare",
  rootstock: "https://public-node.rsk.co",
  megaeth: "https://mainnet.megaeth.com/rpc",
  conflux: "https://evm.confluxrpc.com",
  stable: "https://rpc.stable.xyz",
  tempo: "https://rpc.mainnet.tempo.xyz",
};

const abi = parseAbi([
  "function peers(uint32) view returns (bytes32)",
  "function token() view returns (address)",
  "function approvalRequired() view returns (bool)",
  "function decimals() view returns (uint8)",
]);
let failures = 0;
function check(label, got, want) {
  if (String(got).toLowerCase() === String(want).toLowerCase()) return;
  failures += 1;
  console.error(`FAIL ${label}: chain says ${got}, registry says ${want}`);
}

for (const [coin, chains] of Object.entries(OFT_DEPLOYMENTS)) {
  const home = chains.stellar;
  const homeBytes = `0x${Buffer.from(sdk.StrKey.decodeContract(home.oft)).toString("hex")}`;
  check(`${coin} stellar token`, await stellar(home.oft, "token"), home.token);
  check(`${coin} stellar decimals`, await stellar(home.token, "decimals"), home.decimals);
  for (const [chain, d] of Object.entries(chains)) {
    if (chain === "stellar") continue;
    const peer = await stellar(home.oft, "peer", sdk.xdr.ScVal.scvU32(LZ_EIDS[chain]));
    check(
      `${coin} ${chain} oft`,
      peer ? getAddress(`0x${Buffer.from(peer).toString("hex").slice(-40)}`) : "no peer",
      d.oft,
    );
    const client = createPublicClient({ transport: http(EVM_CHAINS[chain]?.rpcUrl ?? RPC[chain]) });
    const read = (address, functionName, args) =>
      client.readContract({ address, abi, functionName, args });
    check(`${coin} ${chain} peer back`, await read(d.oft, "peers", [LZ_EIDS.stellar]), homeBytes);
    check(`${coin} ${chain} token`, await read(d.oft, "token"), d.token);
    check(`${coin} ${chain} approval`, await read(d.oft, "approvalRequired"), d.approvalRequired);
    check(`${coin} ${chain} decimals`, await read(d.token, "decimals"), d.decimals);
    console.log(`checked ${coin} ${chain}`);
  }
}
if (failures) process.exit(1);
console.log("registry matches mainnet");
