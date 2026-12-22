/**
 * Unsigned LayerZero OFT sends, from Stellar to an EVM chain and from an EVM chain to Stellar.
 *
 * The wallet calls the issuer's own contract: no Xebra contract holds the money. Xebra's fee, when
 * the caller asks for one, is a separate transfer of the same coin that follows the send; it is
 * taken out of the amount the wallet entered, so the wallet is asked for no more than that. The
 * LayerZero fee is paid in the source chain's gas coin, on top.
 */
import {
  Address,
  Asset,
  Contract,
  type Networks,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { type PublicClient, encodeFunctionData, getAddress, isAddress, parseAbi } from "viem";
import {
  LZ_EIDS,
  type OftChain,
  type OftCoin,
  OftError,
  convertOftUnits,
  oftRoute,
} from "../core/oft/index.js";
import { INCLUSION_FEE } from "./stellar.js";

type Hex = `0x${string}`;

export type OftTx =
  | { kind: "stellar"; xdr: string; networkPassphrase: string }
  /** `value` is the LayerZero fee in wei. */
  | { kind: "evm"; to: Hex; data: Hex; value: string };

export interface OftSend {
  /** In order: an approval when the contract needs one, the send, then Xebra's fee if asked for. */
  steps: { id: "approve" | "send" | "fee"; tx: OftTx }[];
  /** What leaves the wallet in all, fee included, in the source chain's units. */
  amount: bigint;
  /** The least that can arrive, in the destination chain's units; the send reverts below it. */
  minReceived: bigint;
  /** LayerZero's fee in the source chain's gas coin: stroops or wei. */
  nativeFee: bigint;
}

/** Xebra's fee on a send: who is paid, and how much, in the source token's own units. */
export interface OftFee {
  to: string;
  amount: bigint;
}

/** Where to read Stellar from. */
export interface StellarSide {
  rpcUrl: string;
  networkPassphrase: Networks | string;
}

async function simulate(
  server: rpc.Server,
  side: StellarSide,
  source: string,
  contract: string,
  method: string,
  args: xdr.ScVal[],
) {
  const account = await server.getAccount(source);
  const tx = new TransactionBuilder(account, {
    fee: INCLUSION_FEE,
    networkPassphrase: side.networkPassphrase,
  })
    .addOperation(new Contract(contract).call(method, ...args))
    .setTimeout(300)
    .build();
  const sim = await server.simulateTransaction(tx);
  return { tx, sim };
}

/** What a successful simulation returned. */
const returned = (sim: rpc.Api.SimulateTransactionResponse) =>
  scValToNative((sim as rpc.Api.SimulateTransactionSuccessResponse).result?.retval as xdr.ScVal);

/** The RPC saying a thing is not there, as opposed to the RPC not answering. */
const notFound = (error: unknown) =>
  (error as { code?: number })?.code === 404 ||
  /not found/i.test(String((error as Error)?.message));

/** `Error(Contract, #N)` from a simulation, without its trace. */
const contractError = (error: string) => error.split("\n")[0] ?? "simulation failed";

function sendParam(to: Uint8Array, eid: number, amount: bigint, min: bigint) {
  const bytes = (b: Uint8Array) => xdr.ScVal.scvBytes(Buffer.from(b));
  const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
  // A contract struct is a map with symbol keys, in alphabetical order.
  const fields: [string, xdr.ScVal][] = [
    ["amount_ld", i128(amount)],
    ["compose_msg", bytes(new Uint8Array())],
    ["dst_eid", nativeToScVal(eid, { type: "u32" })],
    ["extra_options", bytes(new Uint8Array())],
    ["min_amount_ld", i128(min)],
    ["oft_cmd", bytes(new Uint8Array())],
    ["to", bytes(to)],
  ];
  return xdr.ScVal.scvMap(
    fields.map(([k, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val })),
  );
}

function evmRecipient(recipient: string): Uint8Array {
  if (!isAddress(recipient) || /^0x0{40}$/i.test(recipient)) {
    throw new OftError("bad_recipient", "That is not an address on the destination chain.");
  }
  return Buffer.from(getAddress(recipient).slice(2).padStart(64, "0"), "hex");
}

/**
 * The 32 bytes a send into Stellar carries, after checking it can be paid. The Stellar contract
 * pays a contract when one exists at those bytes and an account otherwise, so a `C...` address
 * that does not exist would be paid as an account nobody owns.
 */
export async function stellarOftRecipient(
  coin: OftCoin,
  recipient: string,
  side: StellarSide,
): Promise<Uint8Array> {
  const server = new rpc.Server(side.rpcUrl);
  const token = oftRoute(coin, "stellar", "ethereum").source.token;
  if (StrKey.isValidContract(recipient)) {
    try {
      await server.getContractData(recipient, xdr.ScVal.scvLedgerKeyContractInstance());
    } catch (cause) {
      if (!notFound(cause)) throw cause;
      throw new OftError("recipient_cannot_receive", "No contract exists at that address.", {
        cause,
      });
    }
    return StrKey.decodeContract(recipient);
  }
  if (!StrKey.isValidEd25519PublicKey(recipient)) {
    throw new OftError("bad_recipient", "Send to a G... account or a C... contract.");
  }
  // The token's own balance call fails for an account with no trustline, or none at all.
  const { sim } = await simulate(server, side, recipient, token, "balance", [
    new Address(recipient).toScVal(),
  ]).catch((cause) => {
    if (!notFound(cause)) throw cause;
    throw new OftError("recipient_cannot_receive", "That Stellar account does not exist yet.", {
      cause,
    });
  });
  if (rpc.Api.isSimulationError(sim)) {
    throw new OftError("recipient_cannot_receive", `That account has no ${coin} trustline yet.`);
  }
  const issuer = await simulate(server, side, recipient, token, "name", []);
  if (
    !rpc.Api.isSimulationError(issuer.sim) &&
    String(returned(issuer.sim)).endsWith(`:${recipient}`)
  ) {
    throw new OftError("bad_recipient", "That is the coin's issuer: a payment to it is destroyed.");
  }
  return StrKey.decodeEd25519PublicKey(recipient);
}

export async function buildStellarOftSend(p: {
  coin: OftCoin;
  to: OftChain;
  /** The sending G address. */
  from: string;
  recipient: string;
  /** Stellar units (7 decimals), fee included. */
  amount: bigint;
  stellar: StellarSide;
  /** Xebra's fee, taken out of `amount`; a G address that holds this coin's trustline. */
  fee?: OftFee;
}): Promise<OftSend> {
  const { source, destination } = oftRoute(p.coin, "stellar", p.to);
  const total = convertOftUnits(p.amount, source.decimals, source.decimals);
  if (total <= 0n || total !== p.amount) {
    throw new OftError("bad_amount", "Enter an amount with at most 6 decimal places.");
  }
  const amount = total - (p.fee?.amount ?? 0n);
  if (amount <= 0n || amount !== convertOftUnits(amount, source.decimals, source.decimals)) {
    throw new OftError("bad_amount", "That amount does not cover the fee.");
  }
  const to = evmRecipient(p.recipient);
  const server = new rpc.Server(p.stellar.rpcUrl);
  const call = (contract: string, method: string, args: xdr.ScVal[]) =>
    simulate(server, p.stellar, p.from, contract, method, args);
  const read = async (contract: string, method: string, args: xdr.ScVal[]) => {
    const { sim } = await call(contract, method, args);
    if (rpc.Api.isSimulationError(sim)) {
      throw new OftError("quote_failed", contractError(sim.error));
    }
    return returned(sim);
  };
  const user = new Address(p.from).toScVal();

  if (await read(source.oft, "is_paused", [])) {
    throw new OftError("paused", `${p.coin} sends are paused by the issuer.`);
  }
  const { sim: held } = await call(source.token, "balance", [user]);
  if (rpc.Api.isSimulationError(held) || returned(held) < total) {
    throw new OftError("insufficient_balance", `Your wallet holds less ${p.coin} than that.`);
  }
  const eid = LZ_EIDS[p.to];
  const [limit, , receipt] = await read(source.oft, "quote_oft", [
    user,
    sendParam(to, eid, amount, 0n),
  ]);
  if (amount < limit.min_amount_ld || amount > limit.max_amount_ld) {
    throw new OftError("send_limit", `The ${p.coin} contract does not take that amount now.`);
  }
  const min: bigint = receipt.amount_received_ld;
  const param = sendParam(to, eid, amount, min);
  const fee = await read(source.oft, "quote_send", [user, param, xdr.ScVal.scvBool(false)]);
  const feeArg = xdr.ScVal.scvMap(
    (["native_fee", "zro_fee"] as const).map(
      (k) =>
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol(k),
          val: nativeToScVal(fee[k], { type: "i128" }),
        }),
    ),
  );
  // The fee is paid in XLM inside `send`; a wallet short of it would only see the call refused.
  const xlm = Asset.native().contractId(p.stellar.networkPassphrase);
  const { sim: gas } = await call(xlm, "balance", [user]);
  if (!rpc.Api.isSimulationError(gas) && returned(gas) < fee.native_fee) {
    throw new OftError("insufficient_fee", "Your wallet holds less XLM than the delivery fee.");
  }
  const { tx, sim } = await call(source.oft, "send", [user, param, feeArg, user]);
  if (rpc.Api.isSimulationError(sim)) {
    throw new OftError("quote_failed", contractError(sim.error));
  }
  const steps: OftSend["steps"] = [
    {
      id: "send",
      tx: {
        kind: "stellar",
        xdr: rpc.assembleTransaction(tx, sim).build().toXDR(),
        networkPassphrase: p.stellar.networkPassphrase,
      },
    },
  ];
  if (p.fee) {
    if (!StrKey.isValidEd25519PublicKey(p.fee.to)) {
      throw new OftError("bad_recipient", "Xebra's fee address is not a Stellar account.");
    }
    // Xebra's own account has to hold the coin's trustline, or the fee transfer would fail on chain.
    const { sim: feeHeld } = await call(source.token, "balance", [new Address(p.fee.to).toScVal()]);
    if (rpc.Api.isSimulationError(feeHeld)) {
      throw new OftError(
        "quote_failed",
        `Xebra's fee account cannot hold ${p.coin}: it has no trustline for it.`,
      );
    }
    // A second transaction from the same account, one sequence number on from the send, so both can
    // be signed now and submitted in order.
    const account = await server.getAccount(p.from);
    account.incrementSequenceNumber();
    const transfer = new TransactionBuilder(account, {
      fee: INCLUSION_FEE,
      networkPassphrase: p.stellar.networkPassphrase,
    })
      .addOperation(
        new Contract(source.token).call(
          "transfer",
          user,
          new Address(p.fee.to).toScVal(),
          nativeToScVal(p.fee.amount, { type: "i128" }),
        ),
      )
      .setTimeout(300)
      .build();
    const moved = await server.simulateTransaction(transfer);
    if (rpc.Api.isSimulationError(moved)) {
      throw new OftError("quote_failed", contractError(moved.error));
    }
    steps.push({
      id: "fee",
      tx: {
        kind: "stellar",
        xdr: rpc.assembleTransaction(transfer, moved).build().toXDR(),
        networkPassphrase: p.stellar.networkPassphrase,
      },
    });
  }
  return {
    steps,
    amount: total,
    // Both ends count in their own decimals; the message carries 6.
    minReceived: convertOftUnits(min, source.decimals, destination.decimals),
    nativeFee: fee.native_fee,
  };
}

const OFT_ABI = parseAbi([
  "struct SendParam { uint32 dstEid; bytes32 to; uint256 amountLD; uint256 minAmountLD; bytes extraOptions; bytes composeMsg; bytes oftCmd; }",
  "struct MessagingFee { uint256 nativeFee; uint256 lzTokenFee; }",
  "struct OFTLimit { uint256 minAmountLD; uint256 maxAmountLD; }",
  "struct OFTFeeDetail { int256 feeAmountLD; string description; }",
  "struct OFTReceipt { uint256 amountSentLD; uint256 amountReceivedLD; }",
  "function quoteOFT(SendParam p) view returns (OFTLimit, OFTFeeDetail[], OFTReceipt)",
  "function quoteSend(SendParam p, bool payInLzToken) view returns (MessagingFee)",
  "function send(SendParam p, MessagingFee fee, address refundAddress) payable",
]);

const ERC20_ABI = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address, address) view returns (uint256)",
  "function approve(address, uint256)",
  "function transfer(address, uint256)",
]);

export async function buildEvmOftSend(p: {
  coin: OftCoin;
  from: OftChain;
  /** The sending 0x address. */
  sender: Hex;
  /** A Stellar G or C address. */
  recipient: string;
  /** The source token's units, fee included. */
  amount: bigint;
  /** A client for the source chain. */
  client: PublicClient;
  stellar: StellarSide;
  /** Xebra's fee, taken out of `amount`; a 0x address. */
  fee?: OftFee;
}): Promise<OftSend> {
  if (p.from === "stellar") throw new OftError("no_route", "Use buildStellarOftSend.");
  const { source, destination } = oftRoute(p.coin, p.from, "stellar");
  const dust = 10n ** BigInt(source.decimals - 6);
  if (p.amount <= 0n || p.amount % dust !== 0n) {
    throw new OftError("bad_amount", "Enter an amount with at most 6 decimal places.");
  }
  const sent = p.amount - (p.fee?.amount ?? 0n);
  if (sent <= 0n || sent % dust !== 0n) {
    throw new OftError("bad_amount", "That amount does not cover the fee.");
  }
  if (p.fee && !isAddress(p.fee.to)) {
    throw new OftError("bad_recipient", "Xebra's fee address is not an EVM address.");
  }
  const to = await stellarOftRecipient(p.coin, p.recipient, p.stellar);
  const oft = source.oft as Hex;
  const token = source.token as Hex;
  const erc20 = { address: token, abi: ERC20_ABI } as const;
  if (
    (await p.client.readContract({ ...erc20, functionName: "balanceOf", args: [p.sender] })) <
    p.amount
  ) {
    throw new OftError("insufficient_balance", `Your wallet holds less ${p.coin} than that.`);
  }
  const param = {
    dstEid: LZ_EIDS.stellar,
    to: `0x${Buffer.from(to).toString("hex")}` as Hex,
    amountLD: sent,
    minAmountLD: 0n,
    extraOptions: "0x",
    composeMsg: "0x",
    oftCmd: "0x",
  } as const;
  const priced = async <T>(read: Promise<T>): Promise<T> =>
    read.catch((cause) => {
      throw new OftError("quote_failed", "The coin's contract would not price this send.", {
        cause,
      });
    });
  const [limit, , receipt] = await priced(
    p.client.readContract({ address: oft, abi: OFT_ABI, functionName: "quoteOFT", args: [param] }),
  );
  if (sent < limit.minAmountLD || sent > limit.maxAmountLD) {
    throw new OftError("send_limit", `The ${p.coin} contract does not take that amount now.`);
  }
  const final = { ...param, minAmountLD: receipt.amountReceivedLD };
  const fee = await priced(
    p.client.readContract({
      address: oft,
      abi: OFT_ABI,
      functionName: "quoteSend",
      args: [final, false],
    }),
  );
  if ((await p.client.getBalance({ address: p.sender })) < fee.nativeFee) {
    throw new OftError("insufficient_fee", "Your wallet holds less than the delivery fee.");
  }
  const steps: OftSend["steps"] = [];
  if (source.approvalRequired) {
    const allowed = await p.client.readContract({
      ...erc20,
      functionName: "allowance",
      args: [p.sender, oft],
    });
    if (allowed < sent) {
      const approve = (value: bigint) => ({
        id: "approve" as const,
        tx: {
          kind: "evm" as const,
          to: token,
          data: encodeFunctionData({ abi: ERC20_ABI, functionName: "approve", args: [oft, value] }),
          value: "0",
        },
      });
      // Ethereum's USDT refuses to change a non-zero allowance, so it is cleared first.
      if (allowed > 0n) steps.push(approve(0n));
      steps.push(approve(sent));
    }
  }
  steps.push({
    id: "send",
    tx: {
      kind: "evm",
      to: oft,
      data: encodeFunctionData({
        abi: OFT_ABI,
        functionName: "send",
        args: [final, fee, p.sender],
      }),
      value: fee.nativeFee.toString(),
    },
  });
  if (p.fee) {
    steps.push({
      id: "fee",
      tx: {
        kind: "evm",
        to: token,
        data: encodeFunctionData({
          abi: ERC20_ABI,
          functionName: "transfer",
          args: [getAddress(p.fee.to), p.fee.amount],
        }),
        value: "0",
      },
    });
  }
  return {
    steps,
    amount: p.amount,
    minReceived: convertOftUnits(receipt.amountReceivedLD, source.decimals, destination.decimals),
    nativeFee: fee.nativeFee,
  };
}

/**
 * LayerZero's delivery fee for sending `amount` (source units) from `from` to `to`, in the source
 * chain's gas coin (stroops or wei), without a recipient: the fee does not depend on who is paid.
 * A quote shows it before anyone has entered an address.
 */
export async function quoteOftNativeFee(p: {
  coin: OftCoin;
  from: OftChain;
  to: OftChain;
  amount: bigint;
  stellar: StellarSide;
  /** From Stellar: an existing account to simulate from. */
  account?: string;
  /** From an EVM chain: a client for it. */
  client?: PublicClient;
}): Promise<bigint> {
  const { source } = oftRoute(p.coin, p.from, p.to);
  const dummy = new Uint8Array(32).fill(1);
  if (p.from === "stellar") {
    if (!p.account)
      throw new OftError("quote_failed", "A Stellar account is needed to price this.");
    const server = new rpc.Server(p.stellar.rpcUrl);
    const { sim } = await simulate(server, p.stellar, p.account, source.oft, "quote_send", [
      new Address(p.account).toScVal(),
      sendParam(dummy, LZ_EIDS[p.to], p.amount, 0n),
      xdr.ScVal.scvBool(false),
    ]);
    if (rpc.Api.isSimulationError(sim))
      throw new OftError("quote_failed", contractError(sim.error));
    return returned(sim).native_fee;
  }
  if (!p.client) throw new OftError("quote_failed", "A chain client is needed to price this.");
  try {
    const fee = await p.client.readContract({
      address: source.oft as Hex,
      abi: OFT_ABI,
      functionName: "quoteSend",
      args: [
        {
          dstEid: LZ_EIDS[p.to],
          to: `0x${Buffer.from(dummy).toString("hex")}` as Hex,
          amountLD: p.amount,
          minAmountLD: 0n,
          extraOptions: "0x",
          composeMsg: "0x",
          oftCmd: "0x",
        },
        false,
      ],
    });
    return fee.nativeFee;
  } catch (cause) {
    throw new OftError("quote_failed", "The coin's contract would not price this send.", { cause });
  }
}
