import { StrKey } from "@stellar/stellar-sdk";
import {
  type OftSend,
  type StellarSide,
  type TransferStep,
  buildEvmOftSend,
  buildStellarOftSend,
  quoteOftNativeFee,
} from "@xebra/sdk/build";
import {
  EVM_CHAINS,
  type EvmChainId,
  FEE_TABLE,
  type FeeRule,
  type OftChain,
  type OftCoin,
  OftError,
  type OftErrorCode,
  amountForBurnUnder,
  convertOftUnits,
  feeRuleFor,
  formatUsdcAmount,
  isEvmChainId,
  oftCoins,
  oftRoute,
  priceFee,
  readOftDelivery,
} from "@xebra/sdk/core";
import type { PublicClient } from "viem";
import { ApiError } from "./errors";
import type { Pricing, Quote, TransferStatus } from "./service";

/**
 * Sending USDT0, PYUSD and USDe, between Stellar and an EVM chain, over LayerZero.
 *
 * Kept apart from `service.ts` so the USDC paths are untouched. The wallet calls the issuer's own
 * contract; Xebra holds nothing. Xebra's fee is the same as for USDC (`FEE_TABLE`), taken out of
 * the amount the person enters and paid as a second step in the same coin. A family's routes are
 * listed only while its fee address is set: they are never served free.
 */

/** The coins this service moves. USDC is not one: it goes over CCTP. */
export type CoinSymbol = OftCoin;

export interface CoinDeps {
  /** Xebra's fee address on each source family. Null turns that family's routes off. */
  feeAddresses: { stellar: string | null; evm: string | null };
  stellar: StellarSide;
  evmClient(chain: EvmChainId): PublicClient;
  /** What the service builds with. Absent: the SDK's. Tests pass fakes. */
  sdk?: {
    stellar: typeof buildStellarOftSend;
    evm: typeof buildEvmOftSend;
    nativeFee: typeof quoteOftNativeFee;
    delivery: typeof readOftDelivery;
  };
}

export interface CoinRoute {
  from: "stellar" | EvmChainId;
  to: "stellar" | EvmChainId;
  coins: CoinSymbol[];
}

const QUOTE_TTL_MS = 60_000;
const ALL_COINS: CoinSymbol[] = ["USDT0", "PYUSD", "USDe"];

export function isCoinSymbol(v: string): v is CoinSymbol {
  return (ALL_COINS as string[]).includes(v);
}

/** The chains the public API names that a coin reaches (the registry may hold more). */
function apiChains(): Array<"stellar" | EvmChainId> {
  const out: Array<"stellar" | EvmChainId> = ["stellar"];
  const seen = new Set<string>();
  for (const coin of ALL_COINS) {
    for (const chain of EVM_CHAIN_LIST) {
      if (!seen.has(chain) && oftCoins("stellar", chain as OftChain).includes(coin)) {
        seen.add(chain);
        out.push(chain);
      }
    }
  }
  return out;
}
const EVM_CHAIN_LIST = Object.keys(EVM_CHAINS).filter(isEvmChainId);

const asOft = (id: string): OftChain => id as OftChain;

/** A coin's failure to build, as the API words it. */
function problem(error: OftError, ctx: { coin: string; to: string }): ApiError {
  // A fee account Xebra has not set up is Xebra's to fix; the person is only told to try later.
  if (error.code === "quote_failed") console.error(`[xebra] ${ctx.coin} send: ${error.message}`);
  const code: Record<OftErrorCode, ConstructorParameters<typeof ApiError>[0]> = {
    no_route: "route_unavailable",
    bad_amount: "invalid_amount",
    bad_recipient: "invalid_recipient",
    recipient_cannot_receive: "invalid_recipient",
    paused: "route_unavailable",
    send_limit: "invalid_amount",
    insufficient_balance: "insufficient_balance",
    insufficient_fee: "insufficient_balance",
    quote_failed: "upstream_unavailable",
  };
  const detail: Record<OftErrorCode, string> = {
    no_route: `${ctx.coin} does not go that way.`,
    bad_amount: `${error.message} Nothing was built.`,
    bad_recipient: `${error.message} Nothing was built.`,
    recipient_cannot_receive: `The receiver cannot hold ${ctx.coin} yet: ${error.message} Nothing was built.`,
    paused: `${ctx.coin} sends are paused by the coin's issuer. Nothing was built.`,
    send_limit: `The ${ctx.coin} contract does not take that amount right now. Try another amount.`,
    insufficient_balance: error.message,
    insufficient_fee: `${error.message} Add some to the wallet and build again.`,
    quote_failed: `${ctx.coin}'s contract could not be asked for a price just now. Try again shortly.`,
  };
  return new ApiError(code[error.code as OftErrorCode], detail[error.code as OftErrorCode]);
}

export function createCoinService(deps: CoinDeps, now: () => number, table: readonly FeeRule[]) {
  const sdk = deps.sdk ?? {
    stellar: buildStellarOftSend,
    evm: buildEvmOftSend,
    nativeFee: quoteOftNativeFee,
    delivery: readOftDelivery,
  };

  const feeTo = (from: "stellar" | EvmChainId): string | null =>
    from === "stellar" ? deps.feeAddresses.stellar : deps.feeAddresses.evm;

  /** The routes on offer: every pair a coin reaches, one way or the other, with its fee address set. */
  function routes(): CoinRoute[] {
    const chains = apiChains();
    const out: CoinRoute[] = [];
    for (const evm of chains.filter((c): c is EvmChainId => c !== "stellar")) {
      for (const [from, to] of [
        ["stellar", evm],
        [evm, "stellar"],
      ] as const) {
        if (!feeTo(from)) continue;
        const coins = oftCoins(asOft(from), asOft(to));
        if (coins.length > 0) out.push({ from, to, coins });
      }
    }
    return out;
  }

  function check(coin: string, from: string, to: string) {
    if (!isCoinSymbol(coin)) {
      throw new ApiError("route_unavailable", `Xebra does not send ${coin} this way.`, { coin });
    }
    const offered = routes().find((r) => r.from === from && r.to === to);
    if (!offered || !offered.coins.includes(coin)) {
      throw new ApiError(
        "route_unavailable",
        `Xebra does not send ${coin} from ${from} to ${to} right now.`,
        { coin, from, to },
      );
    }
    return {
      coin,
      from: from as "stellar" | EvmChainId,
      to: to as "stellar" | EvmChainId,
      source: oftRoute(coin, asOft(from), asOft(to)).source,
    };
  }

  /** `amount6` (6 decimals, as the API counts) in the source chain's units for this coin. */
  const inSource = (amount6: bigint, decimals: number) =>
    convertOftUnits(amount6 * 10n ** BigInt(Math.max(0, decimals - 6)), decimals, decimals);

  async function quote(q: {
    coin: string;
    from: string;
    to: string;
    amount: bigint;
    pricing: Pricing;
    sender?: string;
  }): Promise<Quote> {
    const { coin, from, to, source } = check(q.coin, q.from, q.to);
    const rule = feeRuleFor({ product: q.pricing.product, partner: q.pricing.partner }, table);
    const priced = priceFee(
      q.amount,
      { product: q.pricing.product, partner: q.pricing.partner },
      table,
    );
    const minimum = amountForBurnUnder(rule, 10_000n);
    if (q.amount < minimum) {
      throw new ApiError(
        "amount_below_minimum",
        `The smallest ${coin} send is ${formatUsdcAmount(minimum)}: Xebra's fee comes out of the amount.`,
        { minimum },
      );
    }
    let nativeUnits: bigint;
    try {
      nativeUnits = await sdk.nativeFee({
        coin,
        from: asOft(from),
        to: asOft(to),
        amount: inSource(q.amount - priced.fee, source.decimals),
        stellar: deps.stellar,
        ...(from === "stellar"
          ? {
              account:
                q.sender && StrKey.isValidEd25519PublicKey(q.sender)
                  ? q.sender
                  : (deps.feeAddresses.stellar as string),
            }
          : { client: deps.evmClient(from as EvmChainId) }),
      });
    } catch (error) {
      if (error instanceof OftError) throw problem(error, { coin, to });
      throw error;
    }
    const native =
      from === "stellar"
        ? { decimals: 7, token: "XLM" }
        : {
            decimals: EVM_CHAINS[from as EvmChainId].nativeCurrency.decimals,
            token: EVM_CHAINS[from as EvmChainId].nativeCurrency.symbol,
          };
    return {
      from: from as Quote["from"],
      to: to as Quote["to"],
      coin,
      speed: "standard",
      amount: q.amount,
      recipientGets: q.amount - priced.fee,
      fees: {
        xebra: priced.fee,
        circle: 0n,
        delivery: 0n,
        network: { units: nativeUnits, ...native },
        total: priced.fee,
      },
      minimum,
      maximum: null,
      circleStatus: null,
      expiresAt: new Date(now() + QUOTE_TTL_MS).toISOString(),
      feeRule: priced.rule,
    };
  }

  const wireTx = (from: "stellar" | EvmChainId, tx: OftSend["steps"][number]["tx"]) =>
    tx.kind === "stellar"
      ? tx
      : ({
          kind: "evm",
          chainId: EVM_CHAINS[from as EvmChainId].chainId,
          to: tx.to,
          data: tx.data,
          value: tx.value,
        } as const);

  async function build(r: {
    coin: string;
    from: string;
    to: string;
    amount: bigint;
    sender: string;
    recipient: string;
    maxTotalFee?: bigint;
    pricing: Pricing;
  }): Promise<{ quote: Quote; steps: TransferStep[] }> {
    const { coin, from, to, source } = check(r.coin, r.from, r.to);
    const priced = await quote({ ...r, sender: r.sender });
    if (r.maxTotalFee !== undefined && priced.fees.total > r.maxTotalFee) {
      throw new ApiError(
        "fee_above_limit",
        `Fees are now ${formatUsdcAmount(priced.fees.total)}, above the ${formatUsdcAmount(r.maxTotalFee)} limit. Quote again.`,
        { total: priced.fees.total, limit: r.maxTotalFee },
      );
    }
    const feeAddress = feeTo(from) as string;
    const fee = { to: feeAddress, amount: inSource(priced.fees.xebra, source.decimals) };
    const amount = inSource(r.amount, source.decimals);
    let built: OftSend;
    try {
      if (from === "stellar") {
        if (!StrKey.isValidEd25519PublicKey(r.sender)) {
          throw new ApiError("invalid_request", "sender: that is not a Stellar account (G...).");
        }
        built = await sdk.stellar({
          coin,
          to: asOft(to),
          from: r.sender,
          recipient: r.recipient,
          amount,
          stellar: deps.stellar,
          fee,
        });
      } else {
        if (!/^0x[0-9a-fA-F]{40}$/.test(r.sender)) {
          throw new ApiError("invalid_request", "sender: that is not an EVM address (0x...).");
        }
        built = await sdk.evm({
          coin,
          from: asOft(from),
          sender: r.sender as `0x${string}`,
          recipient: r.recipient,
          amount,
          client: deps.evmClient(from as EvmChainId),
          stellar: deps.stellar,
          fee,
        });
      }
    } catch (error) {
      if (error instanceof OftError) throw problem(error, { coin, to });
      throw error;
    }
    const expiresAt = priced.expiresAt;
    const words: Record<string, (n: string) => string> = {
      approve: () => `Let ${coin}'s contract move the ${coin} you are sending.`,
      send: (n) =>
        `Send ${n} ${coin} to the receiver on ${to === "stellar" ? "Stellar" : EVM_CHAINS[to as EvmChainId].name}. LayerZero delivers it, in about ${from === "stellar" ? "half an hour" : "a few minutes to an hour"}.`,
      fee: (n) => `Xebra's fee: ${n} ${coin}, paid after the send.`,
    };
    const net = formatUsdcAmount(priced.recipientGets);
    const steps: TransferStep[] = built.steps.map((s) => ({
      id: s.id,
      chain: from,
      description: words[s.id]?.(s.id === "fee" ? formatUsdcAmount(priced.fees.xebra) : net) ?? "",
      tx: wireTx(from, s.tx),
      expiresAt: s.tx.kind === "stellar" ? expiresAt : null,
    }));
    return { quote: priced, steps };
  }

  async function status(r: { chain: string; tx: string; coin: string }): Promise<TransferStatus> {
    if (!isCoinSymbol(r.coin)) {
      throw new ApiError(
        "invalid_request",
        `coin: ${r.coin} is not one Xebra sends over LayerZero.`,
      );
    }
    if (r.chain !== "stellar" && !isEvmChainId(r.chain)) {
      throw new ApiError("route_unavailable", `${r.coin} does not start on ${r.chain}.`);
    }
    const read = await sdk.delivery(r.tx);
    const base = { chain: r.chain as TransferStatus["chain"], tx: r.tx, claimUrl: null };
    switch (read.state) {
      case "delivered":
        return {
          ...base,
          state: "delivered",
          deliveryTx: read.deliveryTx,
          reason: null,
          circleState: "layerzero:delivered",
        };
      case "on_the_way":
        return {
          ...base,
          state: "delivering",
          deliveryTx: null,
          reason: null,
          circleState: "layerzero:inflight",
        };
      case "stuck":
        return {
          ...base,
          state: "failed",
          deliveryTx: null,
          reason:
            "LayerZero could not deliver this yet. The coins are not lost: anyone can retry the delivery on LayerZero Scan.",
          circleState: "layerzero:stuck",
        };
      case "not_seen":
        return {
          ...base,
          state: "pending",
          deliveryTx: null,
          reason:
            "LayerZero has not seen this transaction yet. It can take a minute after it confirms.",
          circleState: "layerzero:not_seen",
        };
      default:
        throw new ApiError(
          "upstream_unavailable",
          "LayerZero Scan could not be read just now, so nothing is known about this send. Try again shortly.",
        );
    }
  }

  return { routes, quote, build, status };
}

export type CoinService = ReturnType<typeof createCoinService>;
