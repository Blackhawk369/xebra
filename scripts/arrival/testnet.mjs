#!/usr/bin/env node
// Drives the arrival contract on testnet: Arc testnet burn -> Stellar testnet `arrive`.
//
//   node scripts/arrival/testnet.mjs fund <usdc>
//       One-time: make an Arc testnet wallet (.secrets/arrival-testnet-arc.json) and fill it with
//       testnet USDC, bought on the Stellar testnet DEX with friendbot XLM and bridged over by
//       Circle's forwarder. Needs no faucet.
//   node scripts/arrival/testnet.mjs burn <beneficiary> <usdc> [--deposit] [--min-shares N] [--fee USDC] [--adapter C...]
//       Burn on Arc with the arrival hook. Without --deposit the USDC is delivered as it is.
//       --deposit uses the adapter in deployments/testnet.json; --min-shares is in share units.
//   node scripts/arrival/testnet.mjs arrive <arcTxHash> [--plain] [--source IDENTITY]
//       Fetch Circle's attestation and submit `arrive`. Anyone's identity will do (default
//       arrival-testnet-stranger). --plain calls `arrive_plain`, which only the beneficiary's own
//       identity can do.
//   node scripts/arrival/testnet.mjs try-take <arcTxHash>
//       Show that a stranger is refused by MessageTransmitter and by Circle's forwarder.
//       Simulates only.
//
// Testnet only, by construction: every network and address below is a testnet one and there is no
// mainnet switch. Needs the stellar CLI (identities), and `pnpm install` for the SDKs.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildArrivalBurn } from "./hook.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(join(ROOT, "packages/sdk/package.json"));
const sdk = require("@stellar/stellar-sdk");
const viem = require("viem");
const { generatePrivateKey, privateKeyToAccount } = require("viem/accounts");

const deployment = JSON.parse(
  readFileSync(join(ROOT, "deployments/testnet.json"), "utf8"),
).stellarArrival;

const PASSPHRASE = sdk.Networks.TESTNET;
const RPC_URL = "https://soroban-testnet.stellar.org";
const HORIZON_URL = "https://horizon-testnet.stellar.org";
const IRIS = "https://iris-api-sandbox.circle.com";
const USDC_ASSET = new sdk.Asset(
  "USDC",
  "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
);
// https://developers.circle.com/cctp/references/stellar-contracts
const TRANSMITTER = "CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY";
const FORWARDER = "CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ";
// https://developers.circle.com/cctp/references/contract-addresses
const ARC = {
  id: 5042002,
  rpc: "https://rpc.testnet.arc.io",
  domain: 26,
  usdc: "0x3600000000000000000000000000000000000000",
  tokenMessenger: "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA",
};
const ARC_WALLET = join(ROOT, ".secrets/arrival-testnet-arc.json");

// Messages for the contract's own error codes (contracts/stellar-arrival/src/lib.rs).
const ERRORS = {
  1: "This is not a CCTP V2 burn message.",
  2: "This message is from a CCTP version the contract does not read.",
  3: "This message is not for Circle's token messenger.",
  4: "This burn does not mint to the arrival contract.",
  5: "Only another account may complete this message.",
  6: "This message is for another chain.",
  7: "The hook holds no beneficiary address.",
  8: "The beneficiary can never be paid.",
  9: "The beneficiary cannot receive USDC yet. Nothing was minted: create the account or add the USDC trustline, then run the same command again.",
  11: "This message added no USDC to the contract. Nothing was used up.",
};

const [command, ...rest] = process.argv.slice(2);
const flag = (name) => rest.includes(`--${name}`);
const option = (name, fallback) => {
  const i = rest.indexOf(`--${name}`);
  return i < 0 ? fallback : rest[i + 1];
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** "12.5" -> 125000000n for 7 decimals. */
const units = (text, decimals) => viem.parseUnits(text, decimals);

const server = new sdk.rpc.Server(RPC_URL);
const keypair = (identity) =>
  sdk.Keypair.fromSecret(execFileSync("stellar", ["keys", "show", identity]).toString().trim());

const arcChain = viem.defineChain({
  id: ARC.id,
  name: "Arc testnet",
  nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
  rpcUrls: { default: { http: [ARC.rpc] } },
});
const arc = viem.createPublicClient({ chain: arcChain, transport: viem.http() });

function arcAccount() {
  if (!existsSync(ARC_WALLET)) {
    const privateKey = generatePrivateKey();
    const { address } = privateKeyToAccount(privateKey);
    mkdirSync(dirname(ARC_WALLET), { recursive: true });
    writeFileSync(ARC_WALLET, JSON.stringify({ address, privateKey }), { mode: 0o600 });
  }
  return privateKeyToAccount(JSON.parse(readFileSync(ARC_WALLET, "utf8")).privateKey);
}

const usdcAbi = viem.parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
]);
const messengerAbi = viem.parseAbi([
  "function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData)",
]);
const arcUsdc = (address) =>
  arc.readContract({ address: ARC.usdc, abi: usdcAbi, functionName: "balanceOf", args: [address] });

async function arcSend(account, address, abi, functionName, args) {
  const wallet = viem.createWalletClient({ account, chain: arcChain, transport: viem.http() });
  const hash = await wallet.writeContract({ address, abi, functionName, args });
  const receipt = await arc.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`Arc transaction ${hash} reverted`);
  return hash;
}

async function fund(usdc) {
  const identity = option("source", "arrival-testnet-deployer");
  const kp = keypair(identity);
  const horizon = new sdk.Horizon.Server(HORIZON_URL);
  const account = await horizon.loadAccount(kp.publicKey());
  const tx = new sdk.TransactionBuilder(account, { fee: "10000", networkPassphrase: PASSPHRASE })
    .addOperation(sdk.Operation.changeTrust({ asset: USDC_ASSET }))
    .addOperation(
      sdk.Operation.pathPaymentStrictReceive({
        sendAsset: sdk.Asset.native(),
        sendMax: String(Number(usdc) * 2),
        destination: kp.publicKey(),
        destAsset: USDC_ASSET,
        destAmount: usdc,
      }),
    )
    .setTimeout(120)
    .build();
  tx.sign(kp);
  console.log("bought testnet USDC:", (await horizon.submitTransaction(tx)).hash);
  const { address } = arcAccount();
  execFileSync(join(ROOT, "scripts/test-cctp-forwarding.sh"), ["send"], {
    stdio: "inherit",
    env: {
      ...process.env,
      CONFIRM: "SEND",
      SOURCE: identity,
      AMOUNT_USDC: usdc,
      ARC_RECIPIENT: address,
    },
  });
  for (let i = 0; i < 60; i++) {
    const balance = await arcUsdc(address);
    if (balance > 0n)
      return console.log(`${address} holds ${viem.formatUnits(balance, 6)} USDC on Arc testnet`);
    await sleep(5000);
  }
  throw new Error("Circle has not minted on Arc yet. Wait, then check the balance again.");
}

async function burn(beneficiary, usdc) {
  const amount = units(usdc, 6);
  // Xebra's inbound price, 0.01% plus 0.01 USDC, in Stellar's 7 decimals.
  const fee = option("fee") ? units(option("fee"), 7) : (amount * 10n) / 10_000n + 100_000n;
  const deposit = flag("deposit")
    ? {
        adapter: option("adapter", deployment.adapter),
        minShares: BigInt(option("min-shares", "0")),
      }
    : undefined;
  const args = buildArrivalBurn({
    arrival: deployment.contractId,
    usdc: deployment.usdc,
    beneficiary,
    fee,
    deposit,
    amount,
    burnToken: ARC.usdc,
  });
  const account = arcAccount();
  await arcSend(account, ARC.usdc, usdcAbi, "approve", [ARC.tokenMessenger, amount]);
  const hash = await arcSend(
    account,
    ARC.tokenMessenger,
    messengerAbi,
    "depositForBurnWithHook",
    args,
  );
  console.log("hook:", args.at(-1));
  console.log("Arc burn:", hash);
}

async function attested(arcTx) {
  for (let i = 0; i < 90; i++) {
    const res = await fetch(`${IRIS}/v2/messages/${ARC.domain}?transactionHash=${arcTx}`);
    const message = res.ok ? (await res.json()).messages?.[0] : undefined;
    if (message?.status === "complete") {
      return [message.message, message.attestation].map((h) => Buffer.from(h.slice(2), "hex"));
    }
    await sleep(2000);
  }
  throw new Error("Circle has not attested this burn yet. Run the same command again later.");
}

const bytes = (b) => sdk.xdr.ScVal.scvBytes(b);

/**
 * The simulation with its write bytes corrected, and headroom. Every submitter of `arrive` needs
 * this. When the adapter fails and is rolled back, simulation leaves the adapter's and vault's
 * entries out of the write-byte count, but the network charges for them: on testnet it declared
 * 1108 bytes, the network stopped counting at 1116 and rejected the transaction, and the same
 * message with enough budget wrote 1924. So allow for every read-write entry as it stands, on
 * top of what was simulated. It costs under a cent.
 */
async function withHeadroom(sim) {
  const data = sim.transactionData.build();
  const r = data.resources();
  const rw = r.footprint().readWrite();
  const { entries } = await server.getLedgerEntries(...rw);
  // A ledger entry is its data plus 8 bytes (last-modified ledger and extension).
  const existing = entries.reduce((n, e) => n + e.val.toXDR().length + 8, 0);
  const more = (n) => Math.ceil(n * 1.1);
  const writeBytes = more(r.writeBytes() + existing) + 512;
  const fee = (BigInt(sim.minResourceFee) * 12n) / 10n + BigInt(writeBytes) * 100n;
  const transactionData = new sdk.SorobanDataBuilder(data)
    .setResources(
      more(r.instructions()),
      more((r.diskReadBytes ?? r.readBytes).call(r)),
      writeBytes,
    )
    .setResourceFee(fee.toString());
  return { ...sim, transactionData, minResourceFee: fee.toString() };
}

async function build(source, contractId, method, args) {
  const account = await server.getAccount(source);
  return new sdk.TransactionBuilder(account, { fee: "1000000", networkPassphrase: PASSPHRASE })
    .addOperation(new sdk.Contract(contractId).call(method, ...args))
    .setTimeout(300)
    .build();
}

function explain(error) {
  const code = error.match(/Error\(Contract, #(\d+)\)/)?.[1];
  return (ERRORS[code] ? `${ERRORS[code]} ` : "") + error.split("\n")[0];
}

const plainValue = (v) =>
  JSON.stringify(sdk.scValToNative(v), (_, x) =>
    typeof x === "bigint"
      ? x.toString()
      : x?.type === "Buffer"
        ? Buffer.from(x.data).toString("hex")
        : x,
  );

async function rpcCall(method, params) {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return (await res.json()).result;
}

async function arrive(arcTx) {
  const method = flag("plain") ? "arrive_plain" : "arrive";
  const kp = keypair(option("source", "arrival-testnet-stranger"));
  const [message, attestation] = await attested(arcTx);
  const tx = await build(kp.publicKey(), deployment.contractId, method, [
    bytes(message),
    bytes(attestation),
  ]);
  const sim = await server.simulateTransaction(tx);
  if (sdk.rpc.Api.isSimulationError(sim)) {
    console.log(`${method} would fail, so nothing was sent.\n${explain(sim.error)}`);
    process.exitCode = 1;
    return;
  }
  const others = (sim.result.auth ?? []).filter(
    (a) => a.credentials().switch().name !== "sorobanCredentialsSourceAccount",
  );
  if (others.length > 0) {
    console.log(
      `Only the beneficiary can do this, so nothing was sent. Run it again with --source set to the beneficiary's own identity.`,
    );
    process.exitCode = 1;
    return;
  }
  const resources = sim.transactionData.build().resources();
  const footprint = resources.footprint();
  console.log(
    `simulated: ${resources.instructions()} instructions, ${footprint.readOnly().length}+${footprint.readWrite().length} ledger entries, resource fee ${Number(sim.minResourceFee) / 1e7} XLM`,
  );
  console.log("returns:", plainValue(sim.result.retval));
  const prepared = sdk.rpc.assembleTransaction(tx, await withHeadroom(sim)).build();
  prepared.sign(kp);
  const sent = await server.sendTransaction(prepared);
  if (sent.status !== "PENDING")
    throw new Error(`The network refused the transaction: ${sent.status}`);
  console.log("Stellar transaction:", sent.hash);
  // SDK 13 cannot parse this protocol's transaction meta, so read it over raw JSON-RPC.
  for (let i = 0; i < 30; i++) {
    await sleep(2000);
    const got = await rpcCall("getTransaction", { hash: sent.hash });
    if (got.status === "NOT_FOUND") continue;
    console.log("status:", got.status);
    if (got.status !== "SUCCESS") process.exitCode = 1;
    else
      console.log(
        "fee charged:",
        Number(sdk.xdr.TransactionResult.fromXDR(got.resultXdr, "base64").feeCharged()) / 1e7,
        "XLM",
      );
    for (const b64 of got.events?.contractEventsXdr?.flat() ?? []) {
      const event = sdk.xdr.ContractEvent.fromXDR(b64, "base64");
      if (sdk.StrKey.encodeContract(event.contractId()) !== deployment.contractId) continue;
      const body = event.body().v0();
      console.log("event:", ...body.topics().map(plainValue), plainValue(body.data()));
    }
    return;
  }
  throw new Error(`No result yet for ${sent.hash}. Look it up on a testnet explorer.`);
}

/** Both other doors to the mint, tried by somebody who is not the arrival contract. */
async function tryTake(arcTx) {
  const kp = keypair(option("source", "arrival-testnet-stranger"));
  const [message, attestation] = await attested(arcTx);
  const doors = [
    [
      "MessageTransmitter.receive_message",
      TRANSMITTER,
      "receive_message",
      [new sdk.Address(kp.publicKey()).toScVal(), bytes(message), bytes(attestation)],
    ],
    [
      "CctpForwarder.mint_and_forward",
      FORWARDER,
      "mint_and_forward",
      [bytes(message), bytes(attestation)],
    ],
  ];
  for (const [name, contractId, method, args] of doors) {
    const sim = await server.simulateTransaction(
      await build(kp.publicKey(), contractId, method, args),
    );
    if (!sdk.rpc.Api.isSimulationError(sim)) {
      console.log(`${name}: ACCEPTED a stranger. This must not happen.`);
      process.exitCode = 1;
    } else {
      console.log(`${name}: refused, ${sim.error.split("\n")[0]}`);
    }
  }
}

const commands = {
  fund: () => fund(rest[0]),
  burn: () => burn(rest[0], rest[1]),
  arrive: () => arrive(rest[0]),
  "try-take": () => tryTake(rest[0]),
};
if (!commands[command]) {
  console.log(
    "usage: fund <usdc> | burn <beneficiary> <usdc> [...] | arrive <arcTx> [...] | try-take <arcTx>",
  );
  process.exit(1);
}
await commands[command]();
