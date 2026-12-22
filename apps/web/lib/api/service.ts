import { StrKey } from "@stellar/stellar-sdk";
import { type CircleHealth, IrisUnavailable } from "@xebra/cctp-client";
import { type BurnRecipient, FINALITY, encodeReceiveMessage } from "@xebra/cctp-evm";
import {
  InsufficientUsdcError,
  StellarSimulationError,
  type TransferStep,
  buildAptosFeeStep,
  buildEvmBridge,
  buildEvmFeeStep,
  buildHyperliquidFee,
  buildHyperliquidWithdrawal,
  buildStellarBridge,
  normaliseAptosAddress,
} from "@xebra/sdk/build";
import {
  CLAIM_ONLY_DOMAINS,
  EVM_CHAINS,
  type EvmChainId,
  FEE_TABLE,
  type FeePlan,
  type FeeProduct,
  type FeeTier,
  HYPERCORE,
  HYPERLIQUID_DESTINATIONS,
  STELLAR_CCTP_DOMAIN,
  type WrapperTerms,
  amountForBurnUnder,
  bytesToHex,
  checkAddressOn,
  checkSolanaAddress,
  chooseMaxFee,
  evmChainForDomain,
  evmDestinationsFrom,
  evmSendsToStellar,
  evmSendsToSui,
  evmSources,
  feeRuleFor,
  formatTransferId,
  formatUsdc,
  formatUsdcAmount,
  forwardBoundHolds,
  hyperliquidDestinationDomain,
  hyperliquidRefusal,
  isEvmChainId,
  isHyperliquidDestination,
  minimumEvmAmount,
  minimumForwardedAmount,
  minimumWrapperAmount,
  parseTransferId,
  planEvmFee,
  planHyperliquidWithdrawal,
  planWrapperFee,
  priceFee,
  solanaAddressToBytes32,
  stellarBurnRecipient,
  stellarDestination,
  suggestedEvmMinimum,
  suggestedMinimum,
  withTableCeiling,
} from "@xebra/sdk/core";
import { APTOS_CCTP_DOMAIN } from "../aptos/config";
import { humanizeContractError } from "../cctp-bridge";
import { ARC_GAS_RESERVE_UNITS, spendableUsdc } from "../evm-bridge";
import { termsFor } from "../evm-wrapper";
import { formatError } from "../format-error";
import { feeDestination, routeDestination } from "../route-destination";
import {
  STELLAR_RECIPIENT_FORMAT,
  readStellarRecipient,
  stellarRecipientProblem,
} from "../stellar-recipient";
import { SUI_CCTP_DOMAIN } from "../sui-stellar/config";
import { readSuiName, suiNameProblem } from "../suins";
import { createCoinService } from "./coin-service";
import type { Deps, StellarRoutes } from "./deps";
import { ApiError } from "./errors";

type StellarRoutesDomains = StellarRoutes["domains"];

/**
 * Routes, prices and status, once, for every surface that answers them: the public API (`/v1`),
 * the MCP tools and, later, the SDK's own client. Amounts are 6-decimal USDC units throughout;
 * Stellar's 7-decimal stroops are converted here and nowhere else.
 */

export type Speed = "standard" | "fast";
export type SourceId = "stellar" | "sui" | "solana" | "aptos" | "hyperliquid" | EvmChainId;
export type DestId = "stellar" | "sui" | "solana" | EvmChainId;

export interface RouteGroup {
  from: SourceId;
  name: string;
  to: Array<{ id: DestId; name: string; speeds: Speed[] }>;
}

export interface Fees {
  /** What Xebra keeps. */
  xebra: bigint;
  /** Circle's transfer fee (Fast only). */
  circle: bigint;
  /** What Circle is paid to deliver on the destination. */
  delivery: bigint;
  /** From Hyperliquid only: its one-time fee on an account's first withdrawal (0 after). */
  activation?: bigint;
  /**
   * LayerZero sends only: LayerZero's delivery fee, in the source chain's gas coin (`units` of a
   * coin with `decimals`). Paid on top of `total`, never taken from the amount.
   */
  network?: { units: bigint; decimals: number; token: string };
  total: bigint;
}

export interface Quote {
  /** Absent means USDC. */
  coin?: "USDC" | "USDT0" | "PYUSD" | "USDe";
  from: SourceId;
  to: DestId;
  speed: Speed;
  amount: bigint;
  recipientGets: bigint;
  fees: Fees;
  /** The smallest amount this route takes right now, with a margin for fees moving. */
  minimum: bigint;
  /** The largest, or null when the route sets none. */
  maximum: bigint | null;
  circleStatus: "ok" | "degraded" | null;
  /** Fees move; after this the quote should be asked for again. */
  expiresAt: string;
  /**
   * The fee-table rule that priced Xebra's fee (`FEE_TABLE`), or null where a Xebra contract
   * prices it on-chain (Stellar sources, EVM sources through Xebra's wrapper).
   */
  feeRule: string | null;
}

/**
 * Who is asking and for what, for Xebra's fee table: the product the request names, and the id of
 * the caller's valid API key (null without one). A rebalance is priced as one only with a key.
 */
export interface Pricing {
  product: FeeProduct;
  partner: string | null;
}

/** An ordinary transfer from anyone: what every surface without a key (the page, MCP) asks. */
export const ANYONE: Pricing = { product: "transfer", partner: null };

/** A quote plus what produced it, for the surfaces that explain the figures. */
export interface PricedQuote {
  quote: Quote;
  /** Stellar sources: the contract's own figures, in stroops. */
  stellar: { amount: bigint; fee: bigint; deliveryFee: bigint; received: bigint } | null;
  evm: Extract<FeePlan, { ok: true }> | null;
  /** EVM sources through Xebra's wrapper: where to send, and the most it may take in all. */
  evmVia?: { address: string; maxWrapperFee: bigint } | null;
  /**
   * Xebra's flat fee on a route without a Xebra contract, and the address it is paid to on the
   * source chain. The burn is the amount less this fee.
   */
  flat?: { fee: bigint; address: string; rule: string } | null;
  /** From Hyperliquid: the withdrawal's split, and the CCTP domain it is sent to. */
  hyperliquid?: {
    plan: Extract<ReturnType<typeof planHyperliquidWithdrawal>, { ok: true }>;
    domain: number;
  } | null;
}

export type QuoteOption =
  | { speed: Speed; ok: true; priced: PricedQuote }
  | { speed: Speed; ok: false; error: ApiError };

export type DeliveryState = "pending" | "delivering" | "delivered" | "needs_claim" | "failed";

export interface TransferStatus {
  state: DeliveryState;
  chain: SourceId;
  tx: string;
  /** The mint on the destination, once Circle has delivered it. */
  deliveryTx: string | null;
  /** Circle's own words when delivery failed, shortened. */
  reason: string | null;
  /** Where the recipient finishes a delivery that did not complete on its own. */
  claimUrl: string | null;
  /** Circle's state word, for the MCP tool's text. */
  circleState: string;
  /** From Hyperliquid only: Circle's burn on HyperEVM, once Hyperliquid has handed it over. */
  burnTx?: string | null;
}

const QUOTE_TTL_MS = 60_000;
/** Stellar has Standard finality only. */
const STANDARD_FINALITY = 2000;
/** How long a signed Stellar request stays valid; the contract refuses beyond an hour. */
const REQUEST_TTL_SECONDS = 600;
const SUI_ADDRESS = /^0x[0-9a-fA-F]{64}$/;
/** A Sui transaction digest: base58, 32 bytes. */
const SUI_DIGEST = /^[1-9A-HJ-NP-Za-km-z]{32,64}$/;
/** A Solana transaction signature: base58, 64 bytes. */
const SOLANA_SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const SOLANA_DOMAIN = 5;
/**
 * The smallest burn into Stellar from any source but Sui: what the relayer completes
 * (`/api/stellar-inbound/complete`).
 */
const RELAYED_MIN_UNITS = 1_000_000n;
/** The smallest burn into a chain the recipient claims on: with Xebra's 0.01, fees stay within a tenth. */
const CLAIM_ONLY_MIN_BURN = 90_000n;

/**
 * The status routes say `mint: "unknown"` when the mint on Stellar could not be read. That is no
 * verdict on the transfer: answering needs_claim would send someone to claim one already delivered.
 */
function mintUnreadable(): ApiError {
  return new ApiError(
    "upstream_unavailable",
    "Whether the mint already happened on Stellar could not be read just now. That does not mean the transfer needs claiming. Try again shortly.",
  );
}

function checkSender(from: SourceId, sender: string): void {
  const ok =
    from === "hyperliquid"
      ? checkAddressOn(EVM_CHAINS.hyperevm, sender).ok
      : from === "stellar"
        ? StrKey.isValidEd25519PublicKey(sender)
        : from === "sui"
          ? SUI_ADDRESS.test(sender)
          : from === "solana"
            ? checkSolanaAddress(sender).ok
            : from === "aptos"
              ? normaliseAptosAddress(sender) !== null
              : checkAddressOn(EVM_CHAINS[from], sender).ok;
  if (!ok) {
    const who =
      from === "hyperliquid"
        ? "Hyperliquid account (the 0x address of the wallet you trade with)"
        : from === "stellar"
          ? "Stellar account (G...)"
          : from === "sui"
            ? "Sui address (0x + 64 hex)"
            : from === "solana"
              ? "Solana wallet address"
              : from === "aptos"
                ? "Aptos address (0x + hex)"
                : `${EVM_CHAINS[from].name} address`;
    throw new ApiError("invalid_request", `sender must be the ${who} that will sign.`);
  }
}

/**
 * Runs a read against Circle or a chain. Our own refusals pass through; anything else means the
 * upstream could not be asked, which is a "try again" (503), never a verdict on the transfer.
 */
async function upstream<T>(what: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (err) {
    if (err instanceof ApiError || err instanceof InsufficientUsdcError) throw err;
    console.error(`${what} could not be read`, err);
    throw new ApiError(
      "upstream_unavailable",
      `${what} could not be read just now. Try again shortly.`,
      {},
      err instanceof IrisUnavailable ? retryAfter(err.retryAfterMs) : {},
    );
  }
}

/**
 * `Retry-After` for a wait of `ms`, in whole seconds and at least one. A 503 without it falls back
 * to `problem()`'s 10 seconds, which during a 5.5-minute Iris hold sends clients back 30 times.
 */
function retryAfter(ms: number): Record<string, string> {
  return { "Retry-After": String(Math.max(1, Math.ceil(ms / 1000))) };
}

/** How long Circle's health check says our Iris budget is blocked for, from `nowMs`; 0 if not. */
function holdMs(health: CircleHealth | null, nowMs: number): number {
  const until = health?.budget?.blockedUntil ?? null;
  return until !== null && until > nowMs ? until - nowMs : 0;
}

/** Ends a borrowed message with exactly one full stop. */
function sentence(text: string): string {
  return /[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`;
}

function short(have: bigint, need: bigint, chain: string, note = ""): ApiError {
  return new ApiError(
    "insufficient_balance",
    `The sender holds ${formatUsdcAmount(have)} USDC on ${chain}; this transfer needs ${formatUsdcAmount(need)}.${note}`,
    { have, need },
  );
}
const STROOPS_PER_UNIT = 10n;

const SOURCE_NAME = (id: SourceId): string =>
  id === "hyperliquid"
    ? "Hyperliquid"
    : id === "stellar"
      ? "Stellar"
      : id === "sui"
        ? "Sui"
        : id === "solana"
          ? "Solana"
          : id === "aptos"
            ? "Aptos"
            : EVM_CHAINS[id].name;
const DEST_NAME = (id: DestId): string =>
  id === "stellar"
    ? "Stellar"
    : id === "sui"
      ? "Sui"
      : id === "solana"
        ? "Solana"
        : EVM_CHAINS[id].name;

export function isSourceId(v: string): v is SourceId {
  return (
    v === "stellar" ||
    v === "sui" ||
    v === "solana" ||
    v === "aptos" ||
    v === "hyperliquid" ||
    isEvmChainId(v)
  );
}
export function isDestId(v: string): v is DestId {
  return v === "stellar" || v === "sui" || v === "solana" || isEvmChainId(v);
}

const ceilToUnits = (stroops: bigint) => (stroops + STROOPS_PER_UNIT - 1n) / STROOPS_PER_UNIT;
const floorToUnits = (stroops: bigint) => stroops / STROOPS_PER_UNIT;

/** How long a wrapper request stays good once built. The contract allows at most 3,600 s. */
const WRAPPER_DEADLINE_SECS = 1_800;

export function createService(deps: Deps, now: () => number = Date.now) {
  const feeTable = deps.feeTable ?? FEE_TABLE;

  /** Stellar to Sui is on: the page's switch, and domain 8 committed without forwarding. */
  function stellarSendsToSui(stellar: { domains: StellarRoutesDomains }): boolean {
    const cfg = stellar.domains?.get(SUI_CCTP_DOMAIN);
    return deps.stellarToSui === true && cfg !== undefined && !cfg.forward;
  }
  async function routes(): Promise<{ routes: RouteGroup[]; stellarContractRead: boolean }> {
    const stellar = await deps.stellarRoutes();
    const groups: RouteGroup[] = [
      {
        from: "stellar",
        name: "Stellar",
        to: [
          ...stellar.destinations.map((d) => ({
            id: d.id as DestId,
            name: d.name,
            speeds: ["standard"] as Speed[],
          })),
          // Sui, as the bridge page offers it: switched on, and committed on the wrapper as a
          // destination it does not forward to (Circle does not deliver to Sui).
          ...(stellarSendsToSui(stellar)
            ? [{ id: "sui" as const, name: DEST_NAME("sui"), speeds: ["standard"] as Speed[] }]
            : []),
        ],
      },
    ];
    for (const source of evmSources(deps.evmRoutes)) {
      const speeds: Speed[] = EVM_CHAINS[source].fast ? ["standard", "fast"] : ["standard"];
      groups.push({
        from: source,
        name: SOURCE_NAME(source),
        to: [
          ...evmDestinationsFrom(source, deps.evmRoutes).map((id) => ({
            id,
            name: DEST_NAME(id),
            speeds,
          })),
          // Completed by Xebra's relayer; Circle does not deliver there. Standard only.
          ...(evmSendsToStellar(source, deps.evmRoutes)
            ? [
                {
                  id: "stellar" as const,
                  name: DEST_NAME("stellar"),
                  speeds: ["standard"] as Speed[],
                },
              ]
            : []),
          // Minted by Xebra's Sui relayer or the recipient; Circle does not deliver there either.
          ...(evmSendsToSui(source, deps.evmRoutes)
            ? [{ id: "sui" as const, name: DEST_NAME("sui"), speeds: ["standard"] as Speed[] }]
            : []),
        ],
      });
    }
    if (deps.suiStellar.enabled) {
      // Stellar through our relayer; the rest through Circle's Forwarding Service. Standard only:
      // Sui finalises in about a second, so Fast would buy nothing.
      const forwarded = (deps.suiStellar.sendsTo ?? []).filter(
        (id) => id === "solana" || isEvmChainId(id),
      );
      groups.push({
        from: "sui",
        name: "Sui",
        to: (["stellar", ...forwarded] as DestId[]).map((id) => ({
          id,
          name: DEST_NAME(id),
          speeds: ["standard"],
        })),
      });
    }
    const solana = deps.solanaSource;
    if (solana && (solana.stellar || solana.evm.length > 0)) {
      const to: DestId[] = [...(solana.stellar ? (["stellar"] as const) : []), ...solana.evm];
      groups.push({
        from: "solana",
        name: "Solana",
        // Standard only: Circle charges nothing for it, and Solana finalises in seconds.
        to: to.map((id) => ({ id, name: DEST_NAME(id), speeds: ["standard"] })),
      });
    }
    // Aptos, to the chains `APTOS_SENDS_TO` names. Standard only: Aptos finalises in about a
    // second, so Fast would buy nothing.
    const aptos = deps.aptos?.destinations ?? [];
    if (aptos.length > 0) {
      groups.push({
        from: "aptos",
        name: "Aptos",
        to: aptos.map((id) => ({ id, name: DEST_NAME(id), speeds: ["standard"] })),
      });
    }
    // Hyperliquid, to every chain Circle delivers a HyperCore withdrawal to; listed only while
    // Xebra's fee address there is set, so it is never served free. Standard only: Circle's
    // contract burns at finality, about five seconds on HyperEVM.
    if (deps.hyperliquid?.feeAddress) {
      groups.push({
        from: "hyperliquid",
        name: "Hyperliquid",
        to: HYPERLIQUID_DESTINATIONS.map((id) => ({
          id,
          name: DEST_NAME(id),
          speeds: ["standard"],
        })),
      });
    }
    return { routes: groups, stellarContractRead: stellar.domains !== null };
  }

  /** Throws `route_unavailable` unless `from` reaches `to` right now. */
  async function checkRoute(from: SourceId, to: DestId): Promise<void> {
    const { routes: groups } = await routes();
    const live = groups.find((g) => g.from === from)?.to.some((d) => d.id === to) ?? false;
    if (!live) {
      throw new ApiError(
        "route_unavailable",
        `Xebra does not send from ${SOURCE_NAME(from)} to ${DEST_NAME(to)} right now.`,
        { from, to },
      );
    }
  }

  function quoteOf(
    from: SourceId,
    to: DestId,
    speed: Speed,
    amount: bigint,
    p: {
      recipientGets: bigint;
      fees: Omit<Fees, "total">;
      minimum: bigint;
      maximum: bigint | null;
      /** The fee rule that priced Xebra's fee; null where a contract prices it. */
      feeRule?: string | null;
    },
    health: CircleHealth | null,
  ): Quote {
    const { xebra, circle, delivery, activation } = p.fees;
    return {
      from,
      to,
      speed,
      amount,
      recipientGets: p.recipientGets,
      fees:
        activation === undefined
          ? { xebra, circle, delivery, total: xebra + circle + delivery }
          : { xebra, circle, delivery, activation, total: xebra + circle + delivery + activation },
      minimum: p.minimum,
      maximum: p.maximum,
      circleStatus: health ? (health.status === "ok" ? "ok" : "degraded") : null,
      expiresAt: new Date(now() + QUOTE_TTL_MS).toISOString(),
      feeRule: p.feeRule ?? null,
    };
  }

  async function circleFor(from: SourceId, to: DestId, newAccount: boolean): Promise<CircleHealth> {
    const src =
      from === "hyperliquid"
        ? HYPERCORE.burnDomain
        : from === "stellar"
          ? STELLAR_CCTP_DOMAIN
          : from === "sui"
            ? SUI_CCTP_DOMAIN
            : from === "solana"
              ? SOLANA_DOMAIN
              : from === "aptos"
                ? APTOS_CCTP_DOMAIN
                : EVM_CHAINS[from as EvmChainId].cctpDomainId;
    const dst =
      to === "solana"
        ? stellarDestination("solana").domain
        : EVM_CHAINS[to as EvmChainId].cctpDomainId;
    const health = await upstream("Circle's delivery fee", () =>
      newAccount ? deps.circle(src, dst, true) : deps.circle(src, dst),
    );
    if (!health?.quote) {
      // During an Iris hold the health check answers without a quote instead of throwing, so the
      // wait has to come from its budget, not from `IrisUnavailable`.
      const hold = holdMs(health, now());
      throw new ApiError(
        "upstream_unavailable",
        "Circle's delivery fee could not be read just now, so no price can be given. Try again shortly.",
        {},
        hold > 0 ? retryAfter(hold) : {},
      );
    }
    if (health.status === "down") {
      throw new ApiError(
        "upstream_unavailable",
        `Circle is not carrying transfers on this route right now (${health.reasons.join("; ") || "down"}). Do not start one.`,
      );
    }
    return health;
  }

  async function stellarOption(
    to: DestId,
    units: bigint,
    health: CircleHealth,
    needsAccount: boolean,
  ): Promise<QuoteOption> {
    const speed: Speed = "standard";
    const dest = stellarDestination(to as Exclude<DestId, "stellar" | "sui">);
    const [{ domains }, params] = await Promise.all([deps.stellarRoutes(), deps.feeParams()]);
    if (!params) {
      throw new ApiError(
        "upstream_unavailable",
        "The bridge contract's fee schedule could not be read just now. Try again shortly.",
      );
    }
    // The contract's caps for this chain, lowered to the table's ceiling. If the contract cannot be
    // read, only the table's ceiling applies here and the contract checks the rest at signing.
    const committed = domains?.get(dest.domain);
    if (domains && !committed) {
      throw new ApiError(
        "route_unavailable",
        `The bridge contract does not send to ${dest.name} yet.`,
      );
    }
    const cfg = withTableCeiling(
      committed ?? {
        forward: true,
        maxForwardFee: BigInt(Number.MAX_SAFE_INTEGER),
        accountCreation: true,
        maxForwardFeeNewAccount: BigInt(Number.MAX_SAFE_INTEGER),
      },
      dest.evm?.maxForwardFeeUnits ?? null,
    );
    const choice = chooseMaxFee({
      quote: health.quote as NonNullable<CircleHealth["quote"]>,
      needsAccount,
      cfg,
      destinationName: dest.name,
    });
    if (!choice.ok) throw new ApiError("upstream_unavailable", choice.reason);

    const amount = units * STROOPS_PER_UNIT;
    const m = choice.maxFee;
    const minimumStroops = suggestedMinimum(minimumForwardedAmount(m, params));
    const minimum = ceilToUnits(
      params.minTransfer !== undefined && params.minTransfer > minimumStroops
        ? params.minTransfer
        : minimumStroops,
    );
    const maximum = params.maxTransfer !== undefined ? floorToUnits(params.maxTransfer) : null;
    if (!forwardBoundHolds(amount, m, params)) {
      return {
        speed,
        ok: false,
        error: new ApiError(
          "amount_below_minimum",
          `Fees would take more than a tenth of this transfer. Send at least ${formatUsdc(minimumStroops)} USDC to ${dest.name}.`,
          { minimum },
        ),
      };
    }
    if (params.minTransfer !== undefined && amount < params.minTransfer) {
      return {
        speed,
        ok: false,
        error: new ApiError(
          "amount_below_minimum",
          `The bridge contract takes at least ${formatUsdc(params.minTransfer)} USDC per transfer.`,
          { minimum },
        ),
      };
    }
    if (params.maxTransfer !== undefined && amount > params.maxTransfer) {
      return {
        speed,
        ok: false,
        error: new ApiError(
          "amount_above_maximum",
          `The bridge contract takes at most ${formatUsdc(params.maxTransfer)} USDC per transfer.`,
          { maximum },
        ),
      };
    }
    // The contract's split: our fee is the largest of the percentage, the floor and Circle's fee;
    // what is burned is what remains after our share, floored to a whole unit; Circle keeps `m`.
    const pct = (amount * params.feeBps) / 10_000n;
    const base = pct > params.minFee ? pct : params.minFee;
    const fee = base > m ? base : m;
    const after = amount - (fee - m);
    const burned = after - (after % STROOPS_PER_UNIT);
    const received = burned - m;
    return {
      speed,
      ok: true,
      priced: {
        quote: quoteOf(
          "stellar",
          to,
          speed,
          units,
          {
            recipientGets: floorToUnits(received),
            // Xebra's share can carry a seventh decimal; it is shown rounded up, never down.
            fees: { xebra: ceilToUnits(fee - m), circle: 0n, delivery: floorToUnits(m) },
            minimum,
            maximum,
          },
          health,
        ),
        stellar: { amount, fee, deliveryFee: m, received },
        evm: null,
      },
    };
  }

  /**
   * Stellar to Sui through the wrapper, as the bridge page prices it: no delivery fee (`max_fee`
   * 0, the contract must not forward), the contract's own fee and limits. The recipient, or Xebra's
   * Sui relayer paying the gas, submits the mint on Sui.
   */
  async function stellarSuiOption(units: bigint): Promise<QuoteOption> {
    const speed: Speed = "standard";
    const [stellar, params] = await Promise.all([deps.stellarRoutes(), deps.feeParams()]);
    if (!params) {
      throw new ApiError(
        "upstream_unavailable",
        "The bridge contract's fee schedule could not be read just now. Try again shortly.",
      );
    }
    if (!stellarSendsToSui(stellar)) {
      throw new ApiError("route_unavailable", "The bridge contract does not send to Sui yet.");
    }
    const amount = units * STROOPS_PER_UNIT;
    const minimum = params.minTransfer !== undefined ? ceilToUnits(params.minTransfer) : 1n;
    const maximum = params.maxTransfer !== undefined ? floorToUnits(params.maxTransfer) : null;
    if (params.minTransfer !== undefined && amount < params.minTransfer) {
      return {
        speed,
        ok: false,
        error: new ApiError(
          "amount_below_minimum",
          `The bridge contract takes at least ${formatUsdc(params.minTransfer)} USDC per transfer.`,
          { minimum },
        ),
      };
    }
    if (params.maxTransfer !== undefined && amount > params.maxTransfer) {
      return {
        speed,
        ok: false,
        error: new ApiError(
          "amount_above_maximum",
          `The bridge contract takes at most ${formatUsdc(params.maxTransfer)} USDC per transfer.`,
          { maximum },
        ),
      };
    }
    // The contract's split with Circle's share at zero.
    const pct = (amount * params.feeBps) / 10_000n;
    const fee = pct > params.minFee ? pct : params.minFee;
    if (fee >= amount) {
      return {
        speed,
        ok: false,
        error: new ApiError(
          "amount_below_minimum",
          `Xebra's fee would take all of this transfer. Send more than ${formatUsdc(fee)} USDC.`,
          { minimum },
        ),
      };
    }
    const after = amount - fee;
    const burned = after - (after % STROOPS_PER_UNIT);
    return {
      speed,
      ok: true,
      priced: {
        quote: quoteOf(
          "stellar",
          "sui",
          speed,
          units,
          {
            recipientGets: floorToUnits(burned),
            fees: { xebra: ceilToUnits(fee), circle: 0n, delivery: 0n },
            minimum,
            maximum,
          },
          null,
        ),
        stellar: { amount, fee, deliveryFee: 0n, received: burned },
        evm: null,
      },
    };
  }

  /** Where Xebra's flat fee is paid from: null where a Xebra contract takes its own fee. */
  function feeFamily(from: SourceId): "evm" | "solana" | "sui" | "aptos" | null {
    if (from === "stellar") return null;
    // Priced by `hyperliquidOptions`, from its own fee address. Never "no fee" by falling through.
    if (from === "hyperliquid")
      throw new Error("Hyperliquid's fee is priced by hyperliquidOptions");
    if (from === "solana" || from === "sui" || from === "aptos") return from;
    return "evm";
  }

  function isClaimOnly(to: DestId): boolean {
    return (
      to !== "stellar" &&
      to !== "sui" &&
      to !== "solana" &&
      CLAIM_ONLY_DOMAINS.includes(EVM_CHAINS[to].cctpDomainId)
    );
  }

  function destinationDomain(to: DestId): number {
    if (to === "stellar") return STELLAR_CCTP_DOMAIN;
    if (to === "sui") return SUI_CCTP_DOMAIN;
    if (to === "solana") return SOLANA_DOMAIN;
    return EVM_CHAINS[to].cctpDomainId;
  }

  /**
   * Xebra's flat fee on a route that has no Xebra contract, and where it is paid. Null only where
   * this build charges none at all (`deps.feeAddresses` absent). A source whose fee address is not
   * set is refused: a route is never served free by accident.
   */
  function flatFee(
    from: SourceId,
    to: DestId,
    amount: bigint,
    pricing: Pricing,
  ): { fee: bigint; address: string; rule: string } | null {
    const family = feeFamily(from);
    if (!family || !deps.feeAddresses) return null;
    const address = deps.feeAddresses[family];
    if (!address) {
      throw new ApiError(
        "route_unavailable",
        `Transfers from ${SOURCE_NAME(from)} are off for now: Xebra's fee address there is not set up.`,
      );
    }
    const price = priceFee(amount, feeContext(from, to, pricing), feeTable);
    return { fee: price.fee, address, rule: price.rule };
  }

  /** What the fee table matches a request on. */
  function feeContext(from: SourceId, to: DestId, pricing: Pricing) {
    return {
      product: pricing.product,
      partner: pricing.partner,
      from: sourceDomainOf(from),
      to: destinationDomain(to),
    };
  }

  /**
   * A transfer into Stellar with no Circle fee: Xebra's relayer completes the mint. The recipient
   * gets the burn; Xebra's flat fee is paid beside it. `minBurn` is what the relayer completes.
   */
  function relayedToStellar(
    from: Exclude<SourceId, "stellar">,
    amount: bigint,
    minBurn: bigint,
    maximum: bigint | null,
    pricing: Pricing,
  ): { health: CircleHealth | null; options: QuoteOption[] } {
    return unforwarded(from, "stellar", amount, minBurn, maximum, pricing);
  }

  /**
   * A transfer Circle does not deliver and is paid nothing for: into Stellar (Xebra's relayer
   * finishes it) or into a chain where the recipient claims it (Injective, Morph, Pharos).
   * Standard only; Xebra's flat fee beside the burn.
   */
  function unforwarded(
    from: Exclude<SourceId, "stellar">,
    to: DestId,
    amount: bigint,
    minBurn: bigint,
    maximum: bigint | null,
    pricing: Pricing,
  ): { health: CircleHealth | null; options: QuoteOption[] } {
    const flat = flatFee(from, to, amount, pricing);
    const fee = flat?.fee ?? 0n;
    const minimum = flat
      ? amountForBurnUnder(feeRuleFor(feeContext(from, to, pricing), feeTable), minBurn)
      : minBurn;
    const quote = quoteOf(
      from,
      to,
      "standard",
      amount,
      {
        recipientGets: amount > fee ? amount - fee : 0n,
        fees: { xebra: fee, circle: 0n, delivery: 0n },
        minimum,
        maximum,
        feeRule: flat?.rule ?? null,
      },
      null,
    );
    const option: QuoteOption =
      amount < minimum
        ? {
            speed: "standard",
            ok: false,
            error: new ApiError(
              "amount_below_minimum",
              `Send at least ${formatUsdcAmount(minimum)} USDC from ${SOURCE_NAME(from)} to ${DEST_NAME(to)}.`,
              { minimum },
            ),
          }
        : { speed: "standard", ok: true, priced: { quote, stellar: null, evm: null, flat } };
    return { health: null, options: [option] };
  }

  function evmOption(
    from: Exclude<SourceId, "stellar">,
    to: DestId,
    units: bigint,
    speed: Speed,
    tier: FeeTier,
    health: CircleHealth,
    opensAccount: boolean,
    wrapper: { address: string; terms: WrapperTerms } | null,
    pricing: Pricing,
  ): QuoteOption {
    const dest = routeDestination(to as Exclude<DestId, "stellar" | "sui">);
    const destination = feeDestination(dest, opensAccount);
    const flat = wrapper ? null : flatFee(from, to, units, pricing);
    const xebraFee = flat?.fee ?? 0n;
    const plan = wrapper
      ? planWrapperFee({
          amount: units,
          tier,
          destination,
          terms: wrapper.terms,
          opensAccount,
          sourceName: SOURCE_NAME(from),
        })
      : planEvmFee({ amount: units, tier, destination, xebraFee });
    // The figure the page names under the amount field, so a refusal here reads the same there.
    const minimum = suggestedEvmMinimum(
      wrapper ? minimumWrapperAmount(tier, wrapper.terms) : minimumEvmAmount(tier, xebraFee),
    );
    if (!plan.ok) {
      const code =
        plan.kind === "minimum"
          ? "amount_below_minimum"
          : plan.kind === "maximum"
            ? "amount_above_maximum"
            : plan.kind === "amount"
              ? "invalid_amount"
              : "upstream_unavailable";
      return { speed, ok: false, error: new ApiError(code, plan.reason, { minimum }) };
    }
    return {
      speed,
      ok: true,
      priced: {
        quote: quoteOf(
          from,
          to,
          speed,
          units,
          {
            recipientGets: plan.received,
            fees: { xebra: plan.xebraFee, circle: plan.speedFee, delivery: plan.deliveryFee },
            minimum,
            maximum: wrapper ? wrapper.terms.maxTransfer : null,
            feeRule: flat?.rule ?? null,
          },
          health,
        ),
        stellar: null,
        evm: plan,
        evmVia: wrapper ? { address: wrapper.address, maxWrapperFee: plan.fee } : null,
        flat,
      },
    };
  }

  /**
   * Xebra's wrapper on `from`, narrowed to the destination, when this build sends through one there.
   * Unreadable settings stop the quote: an unpriced fee is not a zero fee.
   */
  async function evmWrapperFor(
    from: EvmChainId,
    to: DestId,
  ): Promise<{ address: string; terms: WrapperTerms } | null> {
    const chain = EVM_CHAINS[from];
    const address = deps.evmWrapperAddress?.(chain) ?? null;
    if (!address) return null;
    const settings = await deps.evmWrapperSettings?.(chain);
    if (!settings) {
      throw new ApiError(
        "upstream_unavailable",
        `Xebra's contract on ${chain.name} could not be read just now, so no price can be given. Try again shortly.`,
      );
    }
    const dest = routeDestination(to as Exclude<DestId, "stellar" | "sui">);
    return { address, terms: termsFor(settings, dest.cctpDomainId) };
  }

  /**
   * Every speed the route offers, each priced or refused with its reason. Throws only for what
   * stops the route as a whole (not offered, Circle unreadable or down, contract unreadable).
   */
  async function quoteOptions(q: {
    from: SourceId;
    to: DestId;
    amount: bigint;
    /** Solana: Circle also opens the recipient's USDC account, which costs more. */
    opensAccount?: boolean;
    /** Who is asking and for what. Default: an ordinary transfer from anyone. */
    pricing?: Pricing;
    /**
     * From Hyperliquid: the signer, whose first withdrawal costs Hyperliquid's 1 USDC. Absent: the
     * quote assumes an account that has withdrawn before, and the build prices it exactly.
     */
    sender?: string;
    /** From Hyperliquid: the sender's account, when the caller has already read it. */
    hyperliquidAccount?: { perps: bigint; spot: bigint; activated: boolean };
  }): Promise<{ health: CircleHealth | null; options: QuoteOption[] }> {
    const opensAccount = q.opensAccount ?? false;
    const pricing = q.pricing ?? ANYONE;
    if (q.amount <= 0n) throw new ApiError("invalid_amount", "The amount must be more than zero.");
    if (q.from === "hyperliquid") {
      return hyperliquidOptions(q.to, q.amount, pricing, q.sender, q.hyperliquidAccount);
    }
    await checkRoute(q.from, q.to);

    if (q.from === "aptos") {
      const cap = deps.aptos?.maxUnits ?? null;
      if (cap !== null && q.amount > cap) {
        throw new ApiError(
          "amount_above_maximum",
          `Aptos takes at most ${formatUsdcAmount(cap)} USDC per transfer.`,
          { maximum: cap },
        );
      }
      if (q.to === "stellar") {
        // Nothing forwards into Stellar, so Circle is paid nothing; Xebra's relayer completes it,
        // from 1 USDC (what it accepts from every source but Sui).
        return relayedToStellar("aptos", q.amount, RELAYED_MIN_UNITS, cap, pricing);
      }
      // Circle's Forwarding Service delivers, priced as every direct route is; no wrapper.
      const health = await circleFor("aptos", q.to, opensAccount);
      const tier = health.tiers.standard;
      if (!tier) {
        throw new ApiError(
          "upstream_unavailable",
          "Circle's delivery fee could not be read just now, so no price can be given. Try again shortly.",
        );
      }
      return {
        health,
        options: [
          evmOption("aptos", q.to, q.amount, "standard", tier, health, opensAccount, null, pricing),
        ],
      };
    }

    if (q.from === "sui") {
      const cap = deps.suiStellar.maxUnits;
      if (cap !== null && q.amount > cap) {
        throw new ApiError(
          "amount_above_maximum",
          `Sui to ${DEST_NAME(q.to)} takes at most ${formatUsdcAmount(cap)} USDC per transfer.`,
          { maximum: cap },
        );
      }
    }
    if (q.from === "sui" && q.to !== "stellar") {
      // Circle's Forwarding Service delivers it and keeps the whole `maxFee`, priced as on every
      // direct EVM route. Standard only, with the Sui page's own cap.
      const health = await circleFor("sui", q.to, opensAccount);
      const tier = health.tiers.standard;
      if (!tier) {
        throw new ApiError(
          "upstream_unavailable",
          `Circle is not quoting Sui to ${DEST_NAME(q.to)} right now. Try again shortly.`,
        );
      }
      const option = evmOption(
        "sui",
        q.to,
        q.amount,
        "standard",
        tier,
        health,
        opensAccount,
        null,
        pricing,
      );
      if (option.ok) option.priced.quote.maximum = deps.suiStellar.maxUnits;
      return { health, options: [option] };
    }
    if (q.from === "sui") {
      // Standard finality and no fee from Circle; Xebra's flat fee beside the burn.
      return relayedToStellar("sui", q.amount, 1n, deps.suiStellar.maxUnits, pricing);
    }

    if (q.from === "solana") return solanaOptions(q.to, q.amount, pricing);
    if (q.from !== "stellar" && isClaimOnly(q.to)) {
      // Circle does not deliver there: no hook, no Circle fee, the recipient claims it. Fees
      // within a tenth of the amount, so about 0.10 at least with Xebra's 0.01.
      return unforwarded(q.from, q.to, q.amount, CLAIM_ONLY_MIN_BURN, null, pricing);
    }
    if (q.to === "sui" && q.from !== "stellar") {
      // An EVM chain into Sui (the only sources that list it): no Circle fee, Standard only, never
      // through the wrapper (it always asks Circle to forward). Xebra's Sui relayer submits the
      // mint from a 1 USDC burn; the recipient can always mint it at /claim.
      return unforwarded(q.from, "sui", q.amount, RELAYED_MIN_UNITS, null, pricing);
    }
    if (q.to === "stellar" && q.from !== "stellar") {
      // An EVM chain into Stellar: no Circle fee, Standard only; Xebra's relayer completes it from
      // a 1 USDC burn. Never through the wrapper, whose burn cannot name Stellar's forwarder.
      return relayedToStellar(q.from, q.amount, RELAYED_MIN_UNITS, null, pricing);
    }

    if (q.from === "stellar" && q.to === "sui") {
      // Circle is paid nothing (it does not deliver to Sui), so it is not asked.
      return { health: null, options: [await stellarSuiOption(q.amount)] };
    }
    const health = await circleFor(q.from, q.to, opensAccount);
    if (q.from === "stellar") {
      return { health, options: [await stellarOption(q.to, q.amount, health, opensAccount)] };
    }
    const from = q.from;
    const wrapper = await evmWrapperFor(from, q.to);
    const tiers: Array<[Speed, FeeTier | null]> = [
      ["standard", health.tiers.standard],
      ["fast", EVM_CHAINS[from].fast ? health.tiers.fast : null],
    ];
    const options = tiers
      .filter((t): t is [Speed, FeeTier] => t[1] !== null)
      .map(([speed, tier]) =>
        evmOption(from, q.to, q.amount, speed, tier, health, opensAccount, wrapper, pricing),
      );
    return { health, options };
  }

  /** Hyperliquid's dependencies, or the refusal a person reads when the route is off. */
  function hyperliquidOn(): NonNullable<Deps["hyperliquid"]> & { feeAddress: string } {
    const hl = deps.hyperliquid;
    if (!hl) {
      throw new ApiError(
        "route_unavailable",
        "Withdrawals from Hyperliquid are not switched on here.",
      );
    }
    const feeAddress = hl.feeAddress;
    if (!feeAddress) {
      throw new ApiError(
        "route_unavailable",
        "Withdrawals from Hyperliquid are off for now: Xebra's fee address there is not set up.",
      );
    }
    return { ...hl, feeAddress };
  }

  /**
   * A withdrawal from Hyperliquid, Standard only. Circle's `CoreDepositWallet` sets its own fee per
   * destination (read live), Xebra's fee is the table's, paid as a second signed send on HyperCore,
   * and a first withdrawal from an account also pays Hyperliquid's 1 USDC. `amount` is everything
   * that leaves the Hyperliquid balance.
   */
  async function hyperliquidOptions(
    to: DestId,
    amount: bigint,
    pricing: Pricing,
    sender: string | undefined,
    known: { perps: bigint; spot: bigint; activated: boolean } | undefined,
  ): Promise<{ health: CircleHealth | null; options: QuoteOption[] }> {
    // Refused by destination first, in its own words, before anything is read: to Stellar the
    // USDC would be stuck for good.
    const refused = hyperliquidRefusal(to);
    if (refused || !isHyperliquidDestination(to)) {
      throw new ApiError(
        "route_unavailable",
        refused?.reason ?? `Hyperliquid withdrawals do not go to ${DEST_NAME(to)}.`,
        { from: "hyperliquid", to },
      );
    }
    const hl = hyperliquidOn();
    if (hl.maxUnits !== null && amount > hl.maxUnits) {
      throw new ApiError(
        "amount_above_maximum",
        `Withdrawals from Hyperliquid take at most ${formatUsdcAmount(hl.maxUnits)} USDC each for now.`,
        { maximum: hl.maxUnits },
      );
    }
    const domain = hyperliquidDestinationDomain(to);
    const forwardFee = await upstream("Circle's Hyperliquid contract", () => hl.forwardFee(domain));
    if (forwardFee === null) {
      throw new ApiError(
        "upstream_unavailable",
        "Circle's fee for this withdrawal could not be read from HyperEVM just now, so no price can be given. Try again shortly.",
      );
    }
    if (forwardFee === "paused") {
      throw new ApiError(
        "upstream_unavailable",
        "Circle has paused withdrawals from Hyperliquid for now. Your USDC stays in your Hyperliquid balance. Try again later.",
      );
    }
    let account = known ?? null;
    if (!account && sender) {
      checkSender("hyperliquid", sender.trim());
      account = await upstream("Your Hyperliquid account", () => hl.account(sender.trim()));
      if (!account) {
        throw new ApiError(
          "upstream_unavailable",
          "Your Hyperliquid account could not be read just now, and the price depends on it. Try again shortly.",
        );
      }
    }
    const activationFee = account && !account.activated ? HYPERCORE.activationFee : 0n;
    const rule = feeRuleFor(feeContext("hyperliquid", to, pricing), feeTable);
    const plan = planHyperliquidWithdrawal({ amount, rule, forwardFee, activationFee });
    if (!plan.ok) {
      return {
        health: null,
        options: [
          {
            speed: "standard",
            ok: false,
            error: new ApiError(
              plan.kind === "minimum" ? "amount_below_minimum" : "invalid_amount",
              plan.reason,
              { minimum: plan.minimum },
            ),
          },
        ],
      };
    }
    const quote = quoteOf(
      "hyperliquid",
      to,
      "standard",
      amount,
      {
        recipientGets: plan.received,
        fees: {
          xebra: plan.xebraFee,
          circle: 0n,
          delivery: plan.forwardFee,
          activation: plan.activationFee,
        },
        minimum: plan.minimum,
        maximum: hl.maxUnits,
        feeRule: rule.id,
      },
      null,
    );
    return {
      health: null,
      options: [
        {
          speed: "standard",
          ok: true,
          priced: {
            quote,
            stellar: null,
            evm: null,
            flat: { fee: plan.xebraFee, address: hl.feeAddress, rule: rule.id },
            hyperliquid: { plan, domain },
          },
        },
      ],
    };
  }

  /**
   * Solana's one speed, Standard. To Stellar: no Circle fee, a burn of at least 1 USDC (what the
   * relayer completes). To an EVM chain: Circle's delivery fee, priced as every direct EVM route
   * is. Either way Xebra's flat fee, paid in the burn's own transaction.
   */
  async function solanaOptions(
    to: DestId,
    amount: bigint,
    pricing: Pricing,
  ): Promise<{ health: CircleHealth | null; options: QuoteOption[] }> {
    const cap = deps.solanaSource?.maxUnits ?? null;
    if (cap !== null && amount > cap) {
      throw new ApiError(
        "amount_above_maximum",
        `Transfers from Solana take at most ${formatUsdcAmount(cap)} USDC each.`,
        { maximum: cap },
      );
    }
    if (to === "stellar") {
      return relayedToStellar("solana", amount, RELAYED_MIN_UNITS, cap, pricing);
    }
    const health = await circleFor("solana", to, false);
    const tier = health.tiers.standard;
    if (!tier) {
      throw new ApiError(
        "upstream_unavailable",
        "Circle's delivery fee could not be read just now, so no price can be given. Try again shortly.",
      );
    }
    const chain = EVM_CHAINS[to as EvmChainId];
    const flat = flatFee("solana", to, amount, pricing);
    const xebraFee = flat?.fee ?? 0n;
    const plan = planEvmFee({ amount, tier, destination: chain, xebraFee });
    const minimum = suggestedEvmMinimum(minimumEvmAmount(tier, xebraFee));
    if (!plan.ok) {
      const code =
        plan.kind === "minimum"
          ? "amount_below_minimum"
          : plan.kind === "maximum"
            ? "amount_above_maximum"
            : plan.kind === "amount"
              ? "invalid_amount"
              : "upstream_unavailable";
      return {
        health,
        options: [
          { speed: "standard", ok: false, error: new ApiError(code, plan.reason, { minimum }) },
        ],
      };
    }
    return {
      health,
      options: [
        {
          speed: "standard",
          ok: true,
          priced: {
            quote: quoteOf(
              "solana",
              to,
              "standard",
              amount,
              {
                recipientGets: plan.received,
                fees: { xebra: plan.xebraFee, circle: plan.speedFee, delivery: plan.deliveryFee },
                minimum,
                maximum: cap,
                feeRule: flat?.rule ?? null,
              },
              health,
            ),
            stellar: null,
            evm: plan,
            flat,
          },
        },
      ],
    };
  }

  /** One speed's price, or the reason it cannot be priced. */
  async function quote(q: {
    from: SourceId;
    to: DestId;
    amount: bigint;
    speed?: Speed;
    opensAccount?: boolean;
    /** Who is asking and for what. Default: an ordinary transfer from anyone. */
    pricing?: Pricing;
    /** From Hyperliquid: the signer (a first withdrawal costs Hyperliquid's 1 USDC). */
    sender?: string;
    hyperliquidAccount?: { perps: bigint; spot: bigint; activated: boolean };
  }): Promise<PricedQuote> {
    const speed = q.speed ?? "standard";
    const { options } = await quoteOptions(q);
    const option = options.find((o) => o.speed === speed);
    if (!option) {
      throw new ApiError(
        "route_unavailable",
        `${speed === "fast" ? "Fast" : "Standard"} transfers are not offered from ${SOURCE_NAME(q.from)} to ${DEST_NAME(q.to)}.`,
      );
    }
    if (!option.ok) throw option.error;
    return option.priced;
  }

  /**
   * An EVM burn into Stellar, read from Circle's attestation and Stellar's mint record, or null when
   * it is not one (a burn Circle forwards is answered from Circle's delivery record instead).
   */
  async function evmStellarStatus(chain: EvmChainId, tx: string): Promise<TransferStatus | null> {
    if (!evmSendsToStellar(chain, deps.evmRoutes) || !deps.stellarInboundStatus) return null;
    if (!/^0x[0-9a-f]{64}$/.test(tx)) return null;
    const answer = await deps.stellarInboundStatus(tx, EVM_CHAINS[chain].cctpDomainId);
    if (!answer) {
      throw new ApiError(
        "upstream_unavailable",
        "Circle's status could not be read just now. That does not mean the transfer failed. Try again shortly.",
      );
    }
    const circleState = String(answer.state ?? "unknown");
    if (circleState !== "complete" || typeof answer.refusal === "string") return null;
    // Only `arrive` completes a burn for the arrival contract: /claim and the relayer cannot.
    const arrival = answer.arrival === true;
    const status: TransferStatus = {
      state: answer.delivered === true ? "delivered" : arrival ? "pending" : "needs_claim",
      chain,
      tx,
      deliveryTx: null,
      reason:
        arrival && answer.delivered !== true
          ? "This transfer goes through Xebra's arrival contract and has not been completed there yet."
          : null,
      claimUrl:
        answer.delivered === true || arrival
          ? null
          : `${deps.siteUrl}/claim?tx=${tx}&src=${EVM_CHAINS[chain].cctpDomainId}`,
      circleState,
    };
    // As for Sui: a burn built through /v1 or the SDK is finished by the poll that sees it attested.
    const relay = deps.stellarInboundRelay;
    return status.state === "needs_claim" && relay
      ? relayedStatus(status, () => relay(tx, EVM_CHAINS[chain].cctpDomainId))
      : status;
  }

  /**
   * An EVM burn into Sui, read from Circle's attestation (`/api/attestation`, which names the
   * message's destination), or null when it is not one. Attested and not yet minted, it is handed to
   * Xebra's Sui relayer (which re-reads the mint, so a repeat poll never pays twice); without the
   * relayer, or when it refuses, the recipient claims it at /claim.
   */
  async function evmSuiStatus(chain: EvmChainId, tx: string): Promise<TransferStatus | null> {
    const attestation = deps.build?.attestation;
    if (!evmSendsToSui(chain, deps.evmRoutes) || !attestation) return null;
    if (!/^0x[0-9a-f]{64}$/.test(tx)) return null;
    const domain = EVM_CHAINS[chain].cctpDomainId;
    // Unreadable, not attested yet, or not a burn to Sui: Circle's own record answers, as for any
    // EVM burn (and says so when Circle cannot be read).
    const answer = await attestation(tx, domain).catch(() => null);
    if (answer?.status !== "complete" || Number(answer.destinationDomain) !== SUI_CCTP_DOMAIN) {
      return null;
    }
    const status: TransferStatus = {
      state: "needs_claim",
      chain,
      tx,
      deliveryTx: null,
      reason: null,
      claimUrl: `${deps.siteUrl.replace(/\/+$/, "")}/claim?tx=${tx}&src=${domain}`,
      circleState: "complete",
    };
    const relay = deps.suiMintRelay;
    if (!relay) return status;
    const relayed = await relayedStatus(status, () => relay(tx, domain));
    return relayed.state === "delivered" ? { ...relayed, claimUrl: null } : relayed;
  }

  /**
   * A transfer waiting at `needs_claim`, after asking the relayer to finish it. The relayer's word
   * moves it on (`delivered`, `submitted`, `scheduled`, `pending`); a refusal keeps `needs_claim`
   * with the reason; anything else (off, failed, unreadable) leaves it as it was. Never throws: a
   * status read must not become an error because the relayer is down.
   */
  async function relayedStatus(
    status: TransferStatus,
    run: () => Promise<Record<string, unknown> | null>,
  ): Promise<TransferStatus> {
    let answer: Record<string, unknown> | null = null;
    try {
      answer = await run();
    } catch {
      return status;
    }
    const word = typeof answer?.status === "string" ? answer.status : "";
    const hash = typeof answer?.hash === "string" ? answer.hash : null;
    if (word === "delivered") return { ...status, state: "delivered" };
    if (word === "submitted") return { ...status, state: "delivering", deliveryTx: hash };
    if (word === "scheduled" || word === "pending") return { ...status, state: "delivering" };
    if (word === "refused" && typeof answer?.reason === "string") {
      return { ...status, reason: answer.reason.slice(0, 200) };
    }
    return status;
  }

  async function transferStatus(r: { chain: SourceId; tx: string }): Promise<TransferStatus> {
    if (r.chain === "hyperliquid") return hyperliquidStatus(r.tx);
    if (r.chain === "sui") return suiStatus(r.tx.trim());
    if (r.chain === "solana") return solanaStatus(r.tx.trim());
    if (r.chain === "aptos") {
      const stellar = await aptosStellarStatus(r.tx.trim().toLowerCase());
      if (stellar) return stellar;
    }
    if (r.chain !== "stellar" && r.chain !== "aptos" && isEvmChainId(r.chain)) {
      const stellar = await evmStellarStatus(r.chain, r.tx.trim().toLowerCase());
      if (stellar) return stellar;
      const sui = await evmSuiStatus(r.chain, r.tx.trim().toLowerCase());
      if (sui) return sui;
    }
    return circleStatus(r.chain, r.tx.trim().toLowerCase());
  }

  /**
   * A Solana burn: into Stellar, it is finished by the relayer or the owner's claim, so Stellar's
   * own record is the answer; to an EVM chain, Circle's delivery record is, as for any source.
   */
  async function solanaStatus(tx: string): Promise<TransferStatus> {
    if (!SOLANA_SIGNATURE.test(tx)) {
      throw new ApiError("invalid_request", "tx must be a Solana transaction signature.");
    }
    const stellar = await deps.solanaStellarStatus?.(tx).catch(() => null);
    if (stellar?.state === "complete" && typeof stellar.refusal !== "string") {
      // Could not read the mint on Stellar: saying needs_claim would send someone to claim a
      // transfer that may already be delivered.
      if (stellar.mint === "unknown") throw mintUnreadable();
      return {
        state: stellar.delivered === true ? "delivered" : "needs_claim",
        chain: "solana",
        tx,
        deliveryTx: null,
        reason: null,
        // Finished through POST /v1/claims, or by the relayer; the bridge page follows it itself.
        claimUrl: null,
        circleState: "complete",
      };
    }
    return circleStatus("solana", tx);
  }

  async function circleStatus(
    chain: Exclude<SourceId, "sui">,
    tx: string,
  ): Promise<TransferStatus> {
    const r = { chain, tx };
    const kind =
      r.chain === "stellar"
        ? /^[0-9a-f]{64}$/
        : r.chain === "solana"
          ? SOLANA_SIGNATURE
          : /^0x[0-9a-f]{64}$/;
    if (!kind.test(tx)) {
      throw new ApiError(
        "invalid_request",
        r.chain === "stellar"
          ? "tx must be 64 hex characters, without 0x."
          : "tx must be 0x followed by 64 hex characters.",
      );
    }
    if (r.chain === "aptos" && (deps.aptos?.destinations.length ?? 0) === 0) {
      throw new ApiError("route_unavailable", "Aptos is not switched on here.");
    }
    const domain = sourceDomainOf(r.chain);
    const answer = await deps.delivery(tx, domain);
    if (!answer || answer.status === "unknown") {
      throw new ApiError(
        "upstream_unavailable",
        "Circle's status could not be read just now. That does not mean the transfer failed. Try again shortly.",
      );
    }
    const circleState = String(answer.state ?? "unknown");
    const state: DeliveryState =
      circleState === "delivered"
        ? "delivered"
        : circleState === "forwarding"
          ? "delivering"
          : circleState === "claimable"
            ? "needs_claim"
            : circleState === "failed"
              ? "failed"
              : "pending";
    const claimable = state === "needs_claim" || state === "failed";
    const status: TransferStatus = {
      state,
      chain: r.chain,
      tx,
      deliveryTx: typeof answer.forwardTxHash === "string" ? answer.forwardTxHash : null,
      // Circle's own words, shown as data: short, and nothing is done with them.
      reason: typeof answer.reason === "string" ? answer.reason.slice(0, 200) : null,
      claimUrl: claimable
        ? `${deps.siteUrl.replace(/\/+$/, "")}/claim?tx=${tx}${r.chain === "stellar" ? "" : `&src=${domain}`}`
        : null,
      circleState,
    };
    // A Stellar burn to Sui, attested and waiting for its mint: Xebra's Sui relayer finishes it
    // (it pays only for burns made through Xebra's wrapper), as the bridge page asks it to.
    const relay = deps.suiMintRelay;
    if (
      r.chain === "stellar" &&
      state === "needs_claim" &&
      answer.destinationDomain === SUI_CCTP_DOMAIN &&
      relay
    ) {
      const relayed = await relayedStatus(status, () => relay(tx, STELLAR_CCTP_DOMAIN));
      return relayed.state === "delivered" ? { ...relayed, claimUrl: null } : relayed;
    }
    return status;
  }

  /**
   * A Solana wallet's USDC token account, and whether Circle must open it (which costs more).
   * Refuses rather than guesses when the lookup fails, because the price depends on the answer.
   */
  async function solanaRecipient(
    recipient: string,
  ): Promise<{ tokenAccount: Uint8Array; owner: Uint8Array; opensAccount: boolean }> {
    const b = deps.build;
    if (!b) throw new Error("solanaRecipient needs the build dependencies");
    const check = checkSolanaAddress(recipient.trim());
    if (!check.ok || !check.bytes) {
      throw new ApiError(
        "invalid_recipient",
        `That is not a Solana address: ${sentence(check.error ?? recipient)}`,
      );
    }
    const found = await upstream("The recipient's Solana account", () =>
      b.solanaRecipient(recipient.trim()),
    );
    if (found.status === "unknown") {
      throw new ApiError(
        "upstream_unavailable",
        "Whether the recipient has a USDC account on Solana could not be read just now, and the price depends on it. Try again shortly.",
      );
    }
    return {
      tokenAccount: solanaAddressToBytes32(found.tokenAccount),
      owner: check.bytes,
      opensAccount: found.status === "missing",
    };
  }

  /** Whether a transfer to this Solana wallet must also open its USDC account. */
  async function solanaOpensAccount(recipient: string): Promise<boolean> {
    return (await solanaRecipient(recipient)).opensAccount;
  }

  /** The address behind a SuiNS name, or a refusal: nothing is built for a name in doubt. */
  async function suiNameAddress(name: string): Promise<string> {
    const b = deps.build;
    if (!b) throw new Error("suiNameAddress needs the build dependencies");
    const found = await upstream("The Sui node", () => b.suiName(name));
    if (found.status === "found") return found.address;
    throw new ApiError(
      found.status === "unavailable" ? "upstream_unavailable" : "invalid_recipient",
      suiNameProblem(found.status, name),
    );
  }

  /**
   * Prices the transfer for this sender and recipient, checks what can be checked before anyone
   * signs (addresses, the recipient's account, the sender's balance), and returns the unsigned
   * transactions in signing order. Nothing is signed or sent.
   */
  async function buildTransfer(r: {
    from: SourceId;
    to: DestId;
    amount: bigint;
    sender: string;
    recipient: string;
    speed?: Speed;
    /** The most the caller will let fees come to, typically the total it showed its user. */
    maxTotalFee?: bigint;
    /** Priced exactly as `quote` prices the same request, so the build charges what it showed. */
    pricing?: Pricing;
    /** From Hyperliquid: the chain the signing wallet is on. Default Arbitrum (42161). */
    signatureChainId?: number | undefined;
  }): Promise<{
    quote: Quote;
    steps: TransferStep[];
    resolvedRecipient?: { name: string; address: string };
  }> {
    const name = r.to === "sui" ? readSuiName(r.recipient) : null;
    if (name) {
      const address = await suiNameAddress(name);
      const built = await buildTransfer({ ...r, recipient: address });
      return { ...built, resolvedRecipient: { name, address } };
    }
    const b = deps.build;
    if (!b) throw new Error("buildTransfer needs the build dependencies");
    const sender = r.sender.trim();
    const recipient = r.recipient.trim();
    checkSender(r.from, sender);
    if (r.from === "hyperliquid") return buildHyperliquid({ ...r, sender, recipient }, b);

    // The recipient, read the way the destination needs it.
    let opensAccount = false;
    let mintRecipient: Uint8Array | null = null;
    let solana: { tokenAccount: Uint8Array; owner: Uint8Array } | null = null;
    if (r.to === "solana") {
      const found = await solanaRecipient(recipient);
      opensAccount = found.opensAccount;
      solana = { tokenAccount: found.tokenAccount, owner: found.owner };
      mintRecipient = found.tokenAccount;
    } else if (r.to === "stellar") {
      // A G... account, or a muxed M... address (an exchange's deposit address): the hook carries
      // it whole, and the trustline checked is the G... account's (`lib/stellar-recipient`).
      const into = readStellarRecipient(recipient);
      if (!into) throw new ApiError("invalid_recipient", STELLAR_RECIPIENT_FORMAT);
      const account = await upstream("The recipient's Stellar account", () =>
        b.stellarAccount(into.account),
      );
      const problem = stellarRecipientProblem(into, account);
      if (problem) throw new ApiError("invalid_recipient", problem);
    } else if (r.to === "sui") {
      // The burn mints to these 32 bytes as they are: an EVM address here would be a well-formed
      // Sui address nobody holds the key to.
      if (!SUI_ADDRESS.test(recipient) || /^0x0+$/.test(recipient)) {
        throw new ApiError(
          "invalid_recipient",
          "The recipient must be a Sui address (0x followed by 64 hex characters) or a SuiNS name.",
        );
      }
      // What the Stellar wrapper signs as `mint_recipient`; an EVM burn takes the hex itself.
      mintRecipient = Uint8Array.from(Buffer.from(recipient.slice(2), "hex"));
    } else {
      const check = checkAddressOn(EVM_CHAINS[r.to], recipient);
      if (!check.ok || !check.bytes) {
        throw new ApiError(
          "invalid_recipient",
          `That is not a valid ${EVM_CHAINS[r.to].name} address: ${sentence(check.error ?? recipient)}`,
        );
      }
      mintRecipient = check.bytes;
    }

    const priced = await quote({
      from: r.from,
      to: r.to,
      amount: r.amount,
      ...(r.speed ? { speed: r.speed } : {}),
      opensAccount,
      ...(r.pricing ? { pricing: r.pricing } : {}),
    });
    if (r.maxTotalFee !== undefined && priced.quote.fees.total > r.maxTotalFee) {
      throw new ApiError(
        "fee_above_limit",
        `Fees are now ${formatUsdcAmount(priced.quote.fees.total)} USDC, above the ${formatUsdcAmount(r.maxTotalFee)} USDC limit. Quote again.`,
        { total: priced.quote.fees.total, limit: r.maxTotalFee },
      );
    }

    // Xebra's flat fee, where the route has one: the burn is the rest of the amount.
    const flat = priced.flat ?? null;
    const burnAmount = r.amount - (flat?.fee ?? 0n);
    const suiFee = flat ? { address: flat.address, amount: flat.fee } : undefined;

    if (r.from === "solana") {
      if (!b.solanaBurn) {
        throw new ApiError("route_unavailable", "Sending from Solana is not configured here.");
      }
      const solanaBurn = b.solanaBurn;
      const step = await upstream("Solana's RPC", () =>
        solanaBurn({
          sender,
          amount: burnAmount,
          to: r.to as "stellar" | EvmChainId,
          recipient,
          maxFee: priced.evm?.maxFee ?? 0n,
          ...(flat ? { fee: { owner: flat.address, amount: flat.fee, rule: flat.rule } } : {}),
        }),
      );
      // A Solana transaction names a recent block and stops being valid about a minute later.
      return { quote: priced.quote, steps: [step] };
    }

    if (r.from === "aptos") {
      if (!b.aptosBuild) {
        throw new ApiError("route_unavailable", "Sending from Aptos is not configured here.");
      }
      const build = b.aptosBuild;
      const answer = await upstream("The Aptos node", () =>
        build({
          sender,
          amount: formatUsdcAmount(burnAmount),
          to: r.to,
          recipient,
          ...(priced.evm ? { maxFee: priced.evm.maxFee.toString() } : {}),
        }),
      );
      if (!("transaction" in answer.body)) {
        const reason = answer.body.error;
        const code =
          answer.status === 409
            ? "fee_above_limit"
            : answer.status === 503 || answer.status === 502
              ? "upstream_unavailable"
              : /holds .* USDC|does not exist on chain/.test(reason)
                ? "insufficient_balance"
                : answer.status === 400
                  ? "invalid_request"
                  : "transaction_rejected";
        throw new ApiError(code, reason);
      }
      const t = answer.body.transaction;
      return {
        quote: priced.quote,
        steps: [
          {
            id: "burn",
            chain: "aptos",
            description:
              r.to === "stellar"
                ? "Burn USDC on Aptos; Circle attests it, and the mint on Stellar is completed by Xebra's relayer or by POST /v1/claims."
                : `Burn USDC on Aptos; Circle attests it and its Forwarding Service mints on ${DEST_NAME(r.to)}. Signed after ${priced.quote.expiresAt}, build it again first: the fee may have moved.`,
            tx: { kind: "aptos", chainId: t.chainId, bytecode: t.bytecode, arguments: t.arguments },
            expiresAt: r.to === "stellar" ? null : priced.quote.expiresAt,
          },
          // Circle's burn is a fixed script, so the fee is its own transaction, signed next.
          ...(flat ? [buildAptosFeeStep({ feeAddress: flat.address, fee: flat.fee })] : []),
        ],
      };
    }

    if (r.from === "sui" && r.to === "stellar") {
      try {
        const step = await upstream("The Sui node", () =>
          b.suiBurn({ sender, amount: burnAmount, stellarRecipient: recipient, fee: suiFee }),
        );
        return { quote: priced.quote, steps: [step] };
      } catch (err) {
        if (err instanceof InsufficientUsdcError) throw short(err.have, err.need, "Sui");
        throw err;
      }
    }

    if (r.from === "sui") {
      // To an EVM chain or Solana, delivered by Circle's Forwarding Service. On Solana the burn
      // names the token account, and asks Circle to open it when the quote priced that.
      const plan = priced.evm;
      if (!plan) throw new Error("a Sui forwarded quote without its fee plan");
      const dest = routeDestination(r.to as Exclude<DestId, "stellar" | "sui">);
      try {
        const step = await upstream("The Sui node", () =>
          b.suiForwardBurn({
            sender,
            amount: burnAmount,
            fee: suiFee,
            recipient: solana
              ? {
                  kind: "solana",
                  tokenAccount: bytesToHex(solana.tokenAccount),
                  createAccountFor: opensAccount ? bytesToHex(solana.owner) : undefined,
                }
              : recipient,
            destinationDomain: dest.cctpDomainId,
            maxFee: plan.maxFee,
            destinationName: dest.name,
          }),
        );
        // Circle's fee is fixed into the burn when it is built, as on an EVM source.
        return {
          quote: priced.quote,
          steps: [
            {
              ...step,
              expiresAt: priced.quote.expiresAt,
              description: `${step.description} Signed after ${priced.quote.expiresAt}, build it again first: the fee may have moved.`,
            },
          ],
        };
      } catch (err) {
        if (err instanceof InsufficientUsdcError) throw short(err.have, err.need, "Sui");
        throw err;
      }
    }

    if (r.from === "stellar") {
      const figures = priced.stellar;
      if (!figures || !mintRecipient) throw new Error("a Stellar quote without its figures");
      if (!b.stellarWrapper) {
        throw new ApiError("route_unavailable", "Sending from Stellar is not configured here.");
      }
      // Read like the page reads it: no build while the contract's destinations are unknown.
      if ((await deps.stellarRoutes()).domains === null) {
        throw new ApiError(
          "upstream_unavailable",
          "The bridge contract could not be read just now. Try again shortly.",
        );
      }
      const account = await upstream("The sender's Stellar account", () =>
        b.stellarAccount(sender),
      );
      if (!account.exists) {
        throw new ApiError(
          "insufficient_balance",
          "The sender's Stellar account does not exist yet, so it holds no USDC.",
          { have: 0n, need: r.amount },
        );
      }
      if (account.balance < figures.amount) {
        throw short(
          floorToUnits(account.balance),
          r.amount,
          "Stellar",
          account.hasTrustline ? "" : " It has no USDC trustline.",
        );
      }
      try {
        const step = await buildStellarBridge(b.stellarRpc(), b.stellarWrapper, {
          user: sender,
          amount: figures.amount,
          destinationDomain:
            r.to === "sui"
              ? SUI_CCTP_DOMAIN
              : stellarDestination(r.to as Exclude<DestId, "stellar" | "sui">).domain,
          mintRecipient,
          maxFee: figures.deliveryFee,
          // Pins the fee in this quote: if it rises before the transaction lands, the contract
          // refuses rather than charging more than was shown.
          maxWrapperFee: figures.fee,
          minFinalityThreshold: STANDARD_FINALITY,
          recipientNeedsAccount: opensAccount,
          recipientOwner: opensAccount && solana ? solana.owner : null,
          ttlSeconds: REQUEST_TTL_SECONDS,
        });
        return { quote: priced.quote, steps: [step] };
      } catch (err) {
        if (err instanceof StellarSimulationError) {
          throw new ApiError(
            "transaction_rejected",
            `Stellar would reject this transfer: ${humanizeContractError(formatError(err), b.stellarWrapper.wrapperContractId)}`,
          );
        }
        console.error("stellar build failed", err);
        throw new ApiError(
          "upstream_unavailable",
          "Stellar's RPC could not be reached to prepare the transfer. Try again shortly.",
        );
      }
    }

    // An EVM source: through Xebra's wrapper where the quote priced one, else straight to Circle.
    const source = EVM_CHAINS[r.from];
    const toStellar = r.to === "stellar";
    const toSui = r.to === "sui";
    // Not delivered by Circle: no fee plan, no wrapper, a burn with nothing for Circle.
    const claimOnly = isClaimOnly(r.to);
    const via = toStellar || toSui || claimOnly ? null : (priced.evmVia ?? null);
    const plan = priced.evm;
    if (!plan && !toStellar && !toSui && !claimOnly) {
      throw new Error("an EVM quote without its fee plan");
    }
    const burnRecipient: BurnRecipient = toStellar
      ? // Mint recipient and caller both Circle's Stellar forwarder, the hook naming the account.
        stellarBurnRecipient(recipient)
      : toSui
        ? // The Sui address itself, no hook, any caller: the relayer or the recipient mints it.
          { kind: "sui", address: recipient.toLowerCase() as `0x${string}` }
        : solana
          ? {
              kind: "solana",
              tokenAccount: bytesToHex(solana.tokenAccount),
              createAccountFor: opensAccount ? bytesToHex(solana.owner) : undefined,
            }
          : recipient;
    const { balance, allowance } = await upstream(`The sender's USDC on ${source.name}`, () =>
      b.evmUsdc(source, sender, via ? via.address : source.tokenMessengerAddress),
    );
    if (balance < r.amount) throw short(balance, r.amount, source.name);
    if (spendableUsdc(source, balance) < r.amount) {
      throw new ApiError(
        "insufficient_balance",
        `${source.name} pays gas in USDC. Leave ${formatUsdcAmount(ARC_GAS_RESERVE_UNITS)} USDC in the wallet for it and send up to ${formatUsdcAmount(spendableUsdc(source, balance))}.`,
        { have: balance, need: r.amount + ARC_GAS_RESERVE_UNITS },
      );
    }
    const nowSecs = Math.floor(now() / 1000);
    const steps = buildEvmBridge({
      source,
      from: sender,
      destination: {
        cctpDomainId: toStellar
          ? STELLAR_CCTP_DOMAIN
          : toSui
            ? SUI_CCTP_DOMAIN
            : routeDestination(r.to as Exclude<DestId, "stellar" | "sui">).cctpDomainId,
      },
      recipient: burnRecipient,
      // The burn; Xebra's flat fee, if any, leaves the wallet in its own step after it.
      amount: plan ? plan.burn : burnAmount,
      maxFee: plan ? plan.maxFee : 0n,
      finality: priced.quote.speed === "fast" ? FINALITY.fast : FINALITY.standard,
      via,
      allowance,
      // The wrapper refuses a request past its deadline, and one more than an hour out. Half an
      // hour leaves room for an approval to confirm first.
      deadline: via ? BigInt(nowSecs + WRAPPER_DEADLINE_SECS) : 0n,
      now: nowSecs,
    }).map((step) =>
      // Circle's fee is fixed into the burn when it is built. If an approval comes first and takes
      // longer than the quote lasts, build again: the approval stands, and the burn is re-priced.
      step.id !== "burn"
        ? step
        : toStellar
          ? {
              ...step,
              // No Circle fee to move: the burn does not go stale.
              expiresAt: null,
              description: `Burn USDC on ${source.name}; Circle attests it, and the mint on Stellar is completed by Xebra's relayer or by POST /v1/claims.`,
            }
          : toSui
            ? {
                ...step,
                expiresAt: null,
                description: `Burn USDC on ${source.name}; Circle attests it, and the mint on Sui is submitted by Xebra's relayer, or by the recipient (POST /v1/claims, or ${deps.siteUrl}/claim): Circle does not deliver to Sui.`,
              }
            : claimOnly
              ? {
                  ...step,
                  expiresAt: null,
                  description: `Burn USDC on ${source.name}; Circle attests it, and the recipient claims it on ${DEST_NAME(r.to)} (POST /v1/claims, or ${deps.siteUrl}/claim): Circle does not deliver there.`,
                }
              : {
                  ...step,
                  expiresAt: priced.quote.expiresAt,
                  description: `${step.description} Signed after ${priced.quote.expiresAt}, build it again first: the fee may have moved.`,
                },
    );
    if (flat) {
      steps.push(
        buildEvmFeeStep({
          source,
          feeAddress: flat.address as `0x${string}`,
          fee: flat.fee,
          rule: flat.rule,
        }),
      );
    }
    return { quote: priced.quote, steps };
  }

  /**
   * A withdrawal from Hyperliquid: the signed `sendToEvmWithData`, then Xebra's fee, both
   * user-signed Hyperliquid actions (no gas). Checks what it can before anyone signs: the
   * destination, the recipient, the balance it leaves, and that Xebra's fee account exists on
   * HyperCore (sending to a new account would cost the sender Hyperliquid's 1 USDC).
   */
  async function buildHyperliquid(
    r: {
      to: DestId;
      amount: bigint;
      sender: string;
      recipient: string;
      maxTotalFee?: bigint;
      pricing?: Pricing;
      signatureChainId?: number | undefined;
    },
    b: NonNullable<Deps["build"]>,
  ): Promise<{ quote: Quote; steps: TransferStep[] }> {
    const refused = hyperliquidRefusal(r.to);
    if (refused || !isHyperliquidDestination(r.to)) {
      throw new ApiError(
        "route_unavailable",
        refused?.reason ?? `Hyperliquid withdrawals do not go to ${DEST_NAME(r.to)}.`,
        { from: "hyperliquid", to: r.to },
      );
    }
    const hl = hyperliquidOn();
    const to = r.to;

    // The recipient, as Circle's contract takes it: an EVM address, or on Solana the USDC token
    // account (never the wallet) plus the wallet that owns it, for Circle to open it if needed.
    let recipient: Parameters<typeof buildHyperliquidWithdrawal>[0]["recipient"];
    if (to === "solana") {
      const check = checkSolanaAddress(r.recipient);
      if (!check.ok) {
        throw new ApiError(
          "invalid_recipient",
          `That is not a Solana address: ${sentence(check.error ?? r.recipient)}`,
        );
      }
      const found = await upstream("The recipient's Solana account", () =>
        b.solanaRecipient(r.recipient),
      );
      if (found.status === "unknown") {
        throw new ApiError(
          "upstream_unavailable",
          "The recipient's USDC account on Solana could not be looked up just now. Try again shortly.",
        );
      }
      recipient = { encoding: "base58", tokenAccount: found.tokenAccount, owner: r.recipient };
    } else {
      const check = checkAddressOn(EVM_CHAINS[to], r.recipient);
      if (!check.ok) {
        throw new ApiError(
          "invalid_recipient",
          `That is not a valid ${EVM_CHAINS[to].name} address: ${sentence(check.error ?? r.recipient)}`,
        );
      }
      recipient = { encoding: "hex", address: r.recipient };
    }

    const account = await upstream("Your Hyperliquid account", () => hl.account(r.sender));
    if (!account) {
      throw new ApiError(
        "upstream_unavailable",
        "Your Hyperliquid balance could not be read just now. Try again shortly.",
      );
    }
    const priced = await quote({
      from: "hyperliquid",
      to,
      amount: r.amount,
      sender: r.sender,
      hyperliquidAccount: account,
      ...(r.pricing ? { pricing: r.pricing } : {}),
    });
    if (r.maxTotalFee !== undefined && priced.quote.fees.total > r.maxTotalFee) {
      throw new ApiError(
        "fee_above_limit",
        `Fees are now ${formatUsdcAmount(priced.quote.fees.total)} USDC, above the ${formatUsdcAmount(r.maxTotalFee)} USDC limit. Quote again.`,
        { total: priced.quote.fees.total, limit: r.maxTotalFee },
      );
    }
    const split = priced.hyperliquid;
    if (!split) throw new Error("a Hyperliquid quote without its split");

    // Everything leaves one balance, so the fee can follow the withdrawal from the same place.
    const balance = account.perps >= r.amount ? "perps" : account.spot >= r.amount ? "spot" : null;
    if (!balance) {
      const best = account.perps > account.spot ? account.perps : account.spot;
      if (account.perps + account.spot >= r.amount) {
        throw new ApiError(
          "insufficient_balance",
          `Your USDC is split between Perps (${formatUsdcAmount(account.perps)}) and Spot (${formatUsdcAmount(account.spot)}) on Hyperliquid. Move it so one of them holds ${formatUsdcAmount(r.amount)}, then try again.`,
          { have: best, need: r.amount },
        );
      }
      throw short(
        best,
        r.amount,
        "Hyperliquid",
        " That is what you can withdraw now: USDC held as margin for open positions or orders does not count.",
      );
    }

    // Sending to an account HyperCore has never seen costs the sender 1 USDC. Xebra's fee account
    // is activated once by Xebra; until it is, nobody is charged for it.
    const activation = await upstream("Hyperliquid's account check", () =>
      hl.activationFeeTo(hl.feeAddress, r.sender),
    );
    if (activation === null) {
      throw new ApiError(
        "upstream_unavailable",
        "Hyperliquid could not be asked about Xebra's fee account just now. Try again shortly.",
      );
    }
    if (activation > 0n) {
      console.error("Xebra's HyperCore fee address is not activated", hl.feeAddress);
      throw new ApiError(
        "route_unavailable",
        "Withdrawals from Hyperliquid are paused for a moment while Xebra sets up its fee account there. Nothing was sent. Try again later.",
      );
    }

    const nonce = now();
    const signatureChainId = r.signatureChainId ?? 42161;
    const id = formatTransferId(r.sender, nonce);
    const withdrawal = buildHyperliquidWithdrawal({
      amount: split.plan.withdraw,
      balance,
      destinationDomain: split.domain,
      recipient,
      nonce,
      signatureChainId,
    });
    const fee = buildHyperliquidFee({
      feeAddress: hl.feeAddress,
      amount: split.plan.xebraFee,
      balance,
      nonce: nonce + 1,
      signatureChainId,
    });
    const from = balance === "spot" ? "Spot" : "Perps";
    const expiresAt = priced.quote.expiresAt;
    return {
      quote: priced.quote,
      steps: [
        {
          id: "burn",
          chain: "hyperliquid",
          description: `Withdraw ${formatUsdcAmount(split.plan.withdraw)} USDC from your Hyperliquid ${from} balance; Circle burns it on HyperEVM and delivers ${formatUsdcAmount(split.plan.received)} USDC on ${DEST_NAME(to)}. Sign both steps, then post this one to Hyperliquid first. Track it as GET /v1/transfers/hyperliquid/${id}. Signed after ${expiresAt}, build it again first: the fee may have moved.`,
          tx: withdrawal,
          expiresAt,
        },
        {
          id: "fee",
          chain: "hyperliquid",
          description: `Xebra's fee: ${formatUsdcAmount(split.plan.xebraFee)} USDC from your Hyperliquid ${from} balance to Xebra. Post it to Hyperliquid after the withdrawal.`,
          tx: fee,
          expiresAt,
        },
      ],
    };
  }

  /**
   * A withdrawal from Hyperliquid, named `<sender>:<nonce>` or by its HyperEVM burn's hash: pending
   * until Hyperliquid hands it to Circle, then Circle's own record of the burn on HyperEVM.
   */
  async function hyperliquidStatus(asked: string): Promise<TransferStatus> {
    const tx = asked.trim().toLowerCase();
    const asCircle = async (burn: string): Promise<TransferStatus> => {
      const s = await circleStatus("hyperevm", burn);
      return { ...s, chain: "hyperliquid", tx, burnTx: burn };
    };
    if (/^0x[0-9a-f]{64}$/.test(tx)) return asCircle(tx);
    const id = parseTransferId(tx);
    if (!id) {
      throw new ApiError(
        "invalid_request",
        "tx must be <sender>:<nonce> (the withdrawal's signer and the nonce it was signed with) or the HyperEVM burn's 0x hash.",
      );
    }
    const hl = deps.hyperliquid;
    if (!hl) {
      throw new ApiError(
        "route_unavailable",
        "Withdrawals from Hyperliquid are not switched on here.",
      );
    }
    const found = await upstream("HyperEVM", () => hl.findBurn(id.user, id.nonce));
    if (found === null) {
      throw new ApiError(
        "upstream_unavailable",
        "HyperEVM could not be read just now. That does not mean the withdrawal failed. Try again shortly.",
      );
    }
    if (found === "not_found") {
      // Hyperliquid hands a withdrawal to Circle within seconds. Long after, the likeliest reason
      // is that Hyperliquid refused it, and then nothing left the balance.
      const late = now() - id.nonce > 30 * 60_000;
      return {
        state: "pending",
        chain: "hyperliquid",
        tx,
        deliveryTx: null,
        reason: late
          ? "Hyperliquid has not handed this withdrawal to Circle. If Hyperliquid refused it, the USDC is still in your Hyperliquid balance: check it there."
          : "Hyperliquid has not handed it to Circle yet. This usually takes seconds.",
        claimUrl: null,
        circleState: "queued",
        burnTx: null,
      };
    }
    return asCircle(found.txHash.toLowerCase());
  }

  /** The CCTP domain a transfer from this chain is burned on. */
  function sourceDomainOf(chain: SourceId): number {
    if (chain === "hyperliquid") return HYPERCORE.burnDomain;
    return chain === "stellar"
      ? STELLAR_CCTP_DOMAIN
      : chain === "sui"
        ? SUI_CCTP_DOMAIN
        : chain === "solana"
          ? SOLANA_DOMAIN
          : chain === "aptos"
            ? APTOS_CCTP_DOMAIN
            : EVM_CHAINS[chain].cctpDomainId;
  }

  /**
   * An Aptos burn to Stellar, read the way the Aptos page reads it, or null when it is not one (a
   * burn Circle forwards is answered from Circle's delivery record instead).
   */
  async function aptosStellarStatus(tx: string): Promise<TransferStatus | null> {
    if (!/^0x[0-9a-f]{64}$/.test(tx) || !deps.aptos?.destinations.includes("stellar")) return null;
    if (!deps.aptosStatus) return null;
    const answer = await deps.aptosStatus(tx);
    if (!answer) {
      throw new ApiError(
        "upstream_unavailable",
        "Circle's status could not be read just now. That does not mean the transfer failed. Try again shortly.",
      );
    }
    const circleState = String(answer.state ?? "unknown");
    // Attested but not bound for Stellar: Circle's forwarding record is the answer.
    if (circleState === "complete" && typeof answer.refusal === "string") return null;
    // Not attested yet: whether it is bound for Stellar is not known, so ask Circle's record too.
    if (circleState !== "complete") return null;
    // The burn is Stellar's to finish, but the mint on Stellar could not be read: no verdict.
    if (answer.mint === "unknown") throw mintUnreadable();
    return {
      state: answer.delivered === true ? "delivered" : "needs_claim",
      chain: "aptos",
      tx,
      deliveryTx: null,
      reason: null,
      // Finished by the relayer, or through POST /v1/claims with a Stellar payer.
      claimUrl: null,
      circleState,
    };
  }

  async function suiStatus(digest: string): Promise<TransferStatus> {
    if (!SUI_DIGEST.test(digest)) {
      throw new ApiError("invalid_request", "tx must be a Sui transaction digest.");
    }
    if (!deps.suiStellar.enabled || !deps.suiStatus) {
      throw new ApiError("route_unavailable", "Sui to Stellar is not switched on here.");
    }
    const answer = await deps.suiStatus(digest);
    // A 5xx from the status route is Circle (or the route) failing, not a burn still waiting.
    const httpStatus = typeof answer?.httpStatus === "number" ? answer.httpStatus : 200;
    if (!answer || httpStatus >= 500) {
      throw new ApiError(
        "upstream_unavailable",
        "Circle's status could not be read just now. That does not mean the transfer failed. Try again shortly.",
      );
    }
    const circleState = String(answer.state ?? "unknown");
    const refusal = typeof answer.refusal === "string" ? answer.refusal.slice(0, 200) : null;
    if (circleState === "complete" && answer.delivered !== true && refusal) {
      // Not a burn the Stellar side would complete. A Sui burn to an EVM chain or Solana is
      // minted by Circle's Forwarding Service, so its record, not the Stellar check, is the answer.
      const forwarded = await suiForwarded(digest);
      if (forwarded) return forwarded;
    }
    // A burn Stellar is to finish, but the mint on Stellar could not be read: no verdict.
    if (circleState === "complete" && !refusal && answer.mint === "unknown") {
      throw mintUnreadable();
    }
    // Circle not having indexed the burn yet is "not yet", the same as waiting for attestation.
    const state: DeliveryState =
      circleState !== "complete"
        ? "pending"
        : answer.delivered === true
          ? "delivered"
          : refusal
            ? "failed"
            : "needs_claim";
    const status: TransferStatus = {
      state,
      chain: "sui",
      tx: digest,
      deliveryTx: null,
      reason: refusal,
      // Finished by the relayer, or through POST /v1/claims; the Sui page takes no link.
      claimUrl: null,
      circleState,
    };
    return state === "needs_claim" ? suiRelayed(status) : status;
  }

  /**
   * An attested Sui burn to Stellar that has not been minted: hand it to the relayer, the same one
   * the `/sui` page calls after the user signs, so a burn built through `/v1` or `@xebra/sdk` is
   * finished without an extra call from the integrator. Polling is the trigger because integrators
   * already poll `GET /v1/transfers/sui/{tx}` (and `waitForDelivery` does it for them), and the
   * relayer is idempotent, so a repeat poll costs a read, never a second mint.
   *
   * A relay that is refused, fails, is switched off or cannot be read leaves the transfer at
   * `needs_claim`, so `POST /v1/claims` still finishes it. It never turns a status read into an
   * error.
   */
  async function suiRelayed(status: TransferStatus): Promise<TransferStatus> {
    if (!deps.suiRelay) return status;
    let answer: Record<string, unknown> | null = null;
    try {
      answer = await deps.suiRelay(status.tx);
    } catch {
      return status;
    }
    const word = typeof answer?.status === "string" ? answer.status : "";
    const hash = typeof answer?.hash === "string" ? answer.hash : null;
    if (word === "delivered") return { ...status, state: "delivered" };
    if (word === "submitted") return { ...status, state: "delivering", deliveryTx: hash };
    if (word === "scheduled" || word === "pending") return { ...status, state: "delivering" };
    if (word === "refused" && typeof answer?.reason === "string") {
      // The relayer will not finish it (no trustline, say): the integrator can, and should hear why.
      return { ...status, reason: answer.reason.slice(0, 200) };
    }
    return status;
  }

  /**
   * A Sui burn to anywhere but Stellar, read from Circle's forwarding record as an EVM burn is: minted,
   * minting, or waiting to be claimed at `/claim` (by an EVM wallet, or a Solana one). Null when the
   * burn is not one Circle forwards, or the record could not be read.
   *
   * The record names the burn's destination. Without it (an older answer) only a delivery that is
   * done or under way counts, because Circle never forwards to Stellar and those two say it did.
   */
  async function suiForwarded(digest: string): Promise<TransferStatus | null> {
    const answer = await deps.delivery(digest, SUI_CCTP_DOMAIN).catch(() => null);
    if (!answer || answer.status !== "known") return null;
    const circleState = String(answer.state ?? "unknown");
    const destination =
      typeof answer.destinationDomain === "number" ? answer.destinationDomain : null;
    const forwardedThere = destination !== null && destination !== STELLAR_CCTP_DOMAIN;
    if (!forwardedThere && circleState !== "delivered" && circleState !== "forwarding") {
      return null;
    }
    const state: DeliveryState =
      circleState === "delivered"
        ? "delivered"
        : circleState === "forwarding"
          ? "delivering"
          : circleState === "claimable"
            ? "needs_claim"
            : circleState === "failed"
              ? "failed"
              : "pending";
    const claimable = state === "needs_claim" || state === "failed";
    return {
      state,
      chain: "sui",
      tx: digest,
      deliveryTx: typeof answer.forwardTxHash === "string" ? answer.forwardTxHash : null,
      reason: typeof answer.reason === "string" ? answer.reason.slice(0, 200) : null,
      claimUrl: claimable
        ? `${deps.siteUrl.replace(/\/+$/, "")}/claim?tx=${encodeURIComponent(digest)}&src=${SUI_CCTP_DOMAIN}`
        : null,
      circleState,
    };
  }

  /**
   * The unsigned mint for a transfer whose delivery did not complete on its own, with `payer`
   * paying the destination's fee. Checked before it is returned: a mint that already happened, or
   * one that would revert, is refused here instead of costing anyone a fee.
   */
  async function buildClaim(r: {
    chain: SourceId;
    tx: string;
    payer: string;
    /** Solana only: the wallet that owns the recipient's USDC account, when it must be opened. */
    recipientOwner?: string;
  }): Promise<{ steps: TransferStep[] }> {
    const b = deps.build;
    if (!b) throw new Error("buildClaim needs the build dependencies");
    const payer = r.payer.trim();
    if (r.chain === "hyperliquid") {
      // Circle burned it on HyperEVM; that burn is what is claimed.
      throw new ApiError(
        "invalid_request",
        "A withdrawal from Hyperliquid is claimed by its HyperEVM burn: send chain hyperevm and the burnTx from its status.",
      );
    }

    // A Sui burn to Stellar is minted by a Stellar payer through Circle's forwarder; one to an EVM
    // chain or Solana is claimed there like any other burn, below. The payer says which.
    if (r.chain === "sui" && !StrKey.isValidEd25519PublicKey(payer)) {
      if (!SUI_DIGEST.test(r.tx.trim())) {
        throw new ApiError("invalid_request", "tx must be a Sui transaction digest.");
      }
    } else if (r.chain === "sui") {
      const digest = r.tx.trim();
      if (!SUI_DIGEST.test(digest)) {
        throw new ApiError("invalid_request", "tx must be a Sui transaction digest.");
      }
      // The payer is the transaction's source, so it has to exist (and hold XLM for the fee).
      if (!(await upstream("The payer's Stellar account", () => b.stellarAccount(payer))).exists) {
        throw new ApiError(
          "invalid_request",
          "payer's Stellar account does not exist yet. It needs XLM to pay the fee.",
        );
      }
      const plan = await upstream("Circle's record of this burn", () => b.suiClaim(digest, payer));
      if (!plan.ok) {
        if (plan.delivered)
          throw new ApiError("already_delivered", "This transfer has already been delivered.");
        throw new ApiError(
          /attested/.test(plan.reason) ? "not_ready" : "transaction_rejected",
          plan.reason,
        );
      }
      return {
        steps: [
          {
            id: "claim",
            chain: "stellar",
            description: "Mint the USDC on Stellar and pay it to the recipient the burn names.",
            tx: {
              kind: "stellar",
              xdr: plan.xdr,
              networkPassphrase: b.stellarWrapper?.networkPassphrase ?? "",
            },
            expiresAt: null,
          },
        ],
      };
    }

    const onSolana = r.chain === "solana";
    // Sui digests and Solana signatures are base58, so their case is kept; Sui's was checked above.
    const tx = onSolana || r.chain === "sui" ? r.tx.trim() : r.tx.trim().toLowerCase();
    const kind =
      r.chain === "stellar" ? /^[0-9a-f]{64}$/ : onSolana ? SOLANA_SIGNATURE : /^0x[0-9a-f]{64}$/;
    if (r.chain !== "sui" && !kind.test(tx)) {
      throw new ApiError(
        "invalid_request",
        r.chain === "stellar"
          ? "tx must be 64 hex characters, without 0x."
          : onSolana
            ? "tx must be a Solana transaction signature."
            : "tx must be 0x followed by 64 hex characters.",
      );
    }
    if (r.chain === "aptos" && (deps.aptos?.destinations.length ?? 0) === 0) {
      throw new ApiError("route_unavailable", "Aptos is not switched on here.");
    }
    const srcDomain = sourceDomainOf(r.chain);
    const att = await upstream("Circle's record of this burn", () => b.attestation(tx, srcDomain));
    if (!att || att.status === "unknown") {
      throw new ApiError(
        "upstream_unavailable",
        `Circle's record of this burn could not be read just now${typeof att?.reason === "string" ? ` (${att.reason})` : ""}. Try again shortly.`,
      );
    }
    if (att.status !== "complete") {
      throw new ApiError(
        "not_ready",
        "Circle has not attested this burn yet. Try again in a few minutes.",
      );
    }
    const message = String(att.message) as `0x${string}`;
    const attestation = String(att.attestation) as `0x${string}`;
    const destinationDomain = Number(att.destinationDomain);

    // A Solana or Aptos burn into Stellar: the forwarder's mint, paid for by the payer's Stellar
    // account.
    const fromEvm = r.chain !== "stellar" && isEvmChainId(r.chain);
    if ((onSolana || r.chain === "aptos" || fromEvm) && destinationDomain === STELLAR_CCTP_DOMAIN) {
      const evmClaim = b.stellarInboundClaim;
      const claimStellar = onSolana
        ? b.solanaStellarClaim
        : r.chain === "aptos"
          ? b.aptosClaim
          : evmClaim && fromEvm
            ? (t: string, p: string) =>
                evmClaim(t, p, EVM_CHAINS[r.chain as EvmChainId].cctpDomainId)
            : undefined;
      if (!claimStellar) {
        throw new ApiError(
          "route_unavailable",
          onSolana
            ? "Claims into Stellar are not configured here."
            : "Aptos to Stellar is not switched on here.",
        );
      }
      if (!StrKey.isValidEd25519PublicKey(payer)) {
        throw new ApiError(
          "invalid_request",
          "payer must be the Stellar account (G...) that pays the fee.",
        );
      }
      if (!(await upstream("The payer's Stellar account", () => b.stellarAccount(payer))).exists) {
        throw new ApiError(
          "invalid_request",
          "payer's Stellar account does not exist yet. It needs XLM to pay the fee.",
        );
      }
      const plan = await upstream("Circle's record of this burn", () => claimStellar(tx, payer));
      if (!plan.ok) {
        if (plan.delivered)
          throw new ApiError("already_delivered", "This transfer has already been delivered.");
        // Aptos reports a burn Circle has not attested yet as not ready; Solana keeps its answer.
        throw new ApiError(
          !onSolana && /attested/.test(plan.reason) ? "not_ready" : "transaction_rejected",
          plan.reason,
        );
      }
      return {
        steps: [
          {
            id: "claim",
            chain: "stellar",
            description: "Mint the USDC on Stellar and pay it to the recipient the burn names.",
            tx: {
              kind: "stellar",
              xdr: plan.xdr,
              networkPassphrase: b.stellarWrapper?.networkPassphrase ?? "",
            },
            expiresAt: null,
          },
        ],
      };
    }

    // A burn into Sui: Circle's four-call mint, signed by any Sui wallet that pays the gas. The USDC
    // goes to the address the burn names, whoever signs.
    if (destinationDomain === SUI_CCTP_DOMAIN) {
      const suiMint = b.suiMint;
      if (!suiMint) {
        throw new ApiError("route_unavailable", "Claims into Sui are not configured here.");
      }
      if (!SUI_ADDRESS.test(payer)) {
        throw new ApiError(
          "invalid_request",
          "payer must be the Sui address (0x + 64 hex) that pays the gas.",
        );
      }
      const minted = await upstream("The Sui node", () =>
        suiMint({ sender: payer.toLowerCase(), message, attestation }),
      );
      if (minted.state === "delivered") {
        throw new ApiError("already_delivered", "This transfer has already been delivered.");
      }
      if (minted.state === "refused") {
        throw new ApiError("transaction_rejected", `Sui would reject this mint: ${minted.reason}`);
      }
      return { steps: [minted.step] };
    }

    const evm = evmChainForDomain(destinationDomain);
    if (evm) {
      if (!checkAddressOn(evm, payer).ok) {
        throw new ApiError(
          "invalid_request",
          `payer must be the ${evm.name} address that pays the gas.`,
        );
      }
      const check = await upstream(`${evm.name}'s RPC`, () =>
        b.evmClaimCheck(evm, payer, message, attestation),
      );
      if (check.state === "delivered") {
        throw new ApiError("already_delivered", "This transfer has already been delivered.");
      }
      if (check.state === "expired") {
        throw new ApiError(
          "transaction_rejected",
          "Circle's signature on this Fast transfer has expired. Open the claim page to have it signed again.",
        );
      }
      if (check.state === "refused") {
        throw new ApiError(
          "transaction_rejected",
          `${evm.name} would reject this mint: ${check.reason}`,
        );
      }
      return {
        steps: [
          {
            id: "claim",
            chain: evm.id,
            description: `Mint the USDC on ${evm.name} to the recipient the burn names.`,
            tx: {
              kind: "evm",
              chainId: evm.chainId,
              to: evm.messageTransmitterAddress as `0x${string}`,
              data: encodeReceiveMessage(message, attestation),
              value: "0",
            },
            expiresAt: null,
          },
        ],
      };
    }

    if (destinationDomain === stellarDestination("solana").domain) {
      if (!checkSolanaAddress(payer).ok) {
        throw new ApiError("invalid_request", "payer must be the Solana wallet that pays the fee.");
      }
      const prep = await upstream("Solana's RPC", () =>
        b.solanaClaim({
          message,
          attestation,
          usdcMint: String(att.usdcMint),
          sourceDomainId: Number(att.sourceDomainId),
          payer,
          ...(r.recipientOwner ? { recipientOwner: r.recipientOwner.trim() } : {}),
        }),
      );
      if (prep.state === "delivered") {
        throw new ApiError("already_delivered", "This transfer has already been delivered.");
      }
      if (prep.state === "needs-owner") {
        throw new ApiError("invalid_request", `Claiming needs recipientOwner: ${prep.reason}.`, {
          needs: "recipientOwner",
        });
      }
      // When the recipient has no USDC account yet, return only `open_account`. Returning the
      // mint in the same response gives both the same recent blockhash (~60-90s TTL), which can
      // go stale while the user confirms the first transaction; the client calls createClaim
      // again once the account exists to receive a fresh `claim` step.
      if (prep.setup) {
        return {
          steps: [
            {
              id: "open_account",
              chain: "solana",
              description:
                "Open the recipient's USDC account on Solana (about 0.002 SOL that cannot be reclaimed). Confirm it, then call createClaim again for the claim step.",
              tx: { kind: "solana", transaction: prep.setup },
              expiresAt: null,
            },
          ],
        };
      }
      if (!prep.mint) {
        throw new ApiError("internal_error", "Solana claim could not be built right now.");
      }
      return {
        steps: [
          {
            id: "claim",
            chain: "solana",
            description: "Mint the USDC on Solana into the recipient's USDC account.",
            tx: { kind: "solana", transaction: prep.mint },
            expiresAt: null,
          },
        ],
      };
    }

    if (r.chain === "sui" && destinationDomain === STELLAR_CCTP_DOMAIN) {
      throw new ApiError(
        "invalid_request",
        "payer must be the Stellar account (G...) that pays the fee: this Sui burn mints on Stellar.",
      );
    }
    throw new ApiError(
      "invalid_request",
      "This burn's destination cannot be claimed through the API.",
    );
  }

  const coins = deps.coins ? createCoinService(deps.coins, now, feeTable) : null;
  const noCoins = () =>
    new ApiError("route_unavailable", "Xebra does not send coins other than USDC right now.");

  return {
    coinRoutes: async () => coins?.routes() ?? [],
    coinQuote: async (q: Parameters<NonNullable<typeof coins>["quote"]>[0]) =>
      coins ? { quote: await coins.quote(q) } : Promise.reject(noCoins()),
    buildCoinTransfer: async (r: Parameters<NonNullable<typeof coins>["build"]>[0]) =>
      coins ? coins.build(r) : Promise.reject(noCoins()),
    coinStatus: async (r: Parameters<NonNullable<typeof coins>["status"]>[0]) =>
      coins ? coins.status(r) : Promise.reject(noCoins()),
    routes,
    checkRoute,
    quoteOptions,
    quote,
    buildTransfer,
    buildClaim,
    solanaOpensAccount,
    transferStatus,
    SOURCE_NAME,
    DEST_NAME,
  };
}

export type Service = ReturnType<typeof createService>;
