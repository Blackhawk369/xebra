import type {
  ClaimBuild,
  Coin,
  TransferBuild,
  Quote as WireQuote,
  TransferStatus as WireStatus,
} from "@xebra/sdk";
import type { TransferStep } from "@xebra/sdk/build";
import { formatUsdcAmount } from "@xebra/sdk/core";
import type { CoinRoute } from "./coin-service";
import type { DestId, Quote, RouteGroup, SourceId, Speed, TransferStatus } from "./service";

/**
 * The service's values as the API sends them: 6-decimal bigints become decimal strings, and fields
 * meant only for the MCP tools' sentences are dropped.
 */

const amount = (units: bigint): string => formatUsdcAmount(units);

/**
 * The routes as the API sends them. Every route carries `coins`: USDC, and the LayerZero coins
 * where a pair has them too (the same pair can be listed once, with all its coins).
 */
export function routesToWire(groups: RouteGroup[], complete: boolean, coins: CoinRoute[] = []) {
  const routes: Array<{
    from: SourceId;
    to: DestId;
    speeds: Speed[];
    coins: Coin[];
  }> = groups.flatMap((g) =>
    g.to.map((d) => ({
      from: g.from,
      to: d.id,
      speeds: d.speeds,
      coins: ["USDC" as Coin, ...coinsOn(coins, g.from, d.id)],
    })),
  );
  // A coin pair no USDC route lists (Stellar to Ink, say) is its own route.
  for (const c of coins) {
    if (!routes.some((r) => r.from === c.from && r.to === c.to)) {
      routes.push({ from: c.from, to: c.to, speeds: ["standard"], coins: [...c.coins] });
    }
  }
  return { routes, complete };
}

const coinsOn = (coins: CoinRoute[], from: string, to: string): Coin[] =>
  coins.find((c) => c.from === from && c.to === to)?.coins ?? [];

const nativeAmount = (n: { units: bigint; decimals: number }): string => {
  const whole = n.units / 10n ** BigInt(n.decimals);
  const frac = (n.units % 10n ** BigInt(n.decimals)).toString().padStart(n.decimals, "0");
  return `${whole}.${frac}`.replace(/0+$/, "").replace(/\.$/, "");
};

export function quoteToWire(q: Quote): WireQuote {
  return {
    ...(q.coin ? { coin: q.coin } : {}),
    from: q.from,
    to: q.to,
    speed: q.speed,
    amount: amount(q.amount),
    recipientGets: amount(q.recipientGets),
    fees: {
      xebra: amount(q.fees.xebra),
      circle: amount(q.fees.circle),
      delivery: amount(q.fees.delivery),
      // Hyperliquid only; other routes send no such field.
      ...(q.fees.activation !== undefined ? { activation: amount(q.fees.activation) } : {}),
      ...(q.fees.network
        ? { network: { amount: nativeAmount(q.fees.network), token: q.fees.network.token } }
        : {}),
      total: amount(q.fees.total),
    },
    minimum: amount(q.minimum),
    maximum: q.maximum === null ? null : amount(q.maximum),
    circleStatus: q.circleStatus,
    expiresAt: q.expiresAt,
    feeRule: q.feeRule,
  };
}

export function buildToWire(b: {
  quote: Quote;
  steps: TransferStep[];
  resolvedRecipient?: { name: string; address: string };
}): TransferBuild {
  return {
    quote: quoteToWire(b.quote),
    steps: b.steps,
    ...(b.resolvedRecipient ? { resolvedRecipient: b.resolvedRecipient } : {}),
  };
}

export function claimToWire(b: { steps: TransferStep[] }): ClaimBuild {
  return { steps: b.steps };
}

export function statusToWire(s: TransferStatus): WireStatus {
  return {
    state: s.state,
    chain: s.chain,
    tx: s.tx,
    deliveryTx: s.deliveryTx,
    reason: s.reason,
    claimUrl: s.claimUrl,
    ...(s.burnTx !== undefined ? { burnTx: s.burnTx } : {}),
  };
}

/** An error's extra fields for the problem body: amounts as strings, other values as they are. */
export function extraToWire(extra: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(extra).map(([k, v]) => [k, typeof v === "bigint" ? amount(v) : v]),
  );
}
