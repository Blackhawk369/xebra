import {
  ClaimBuildSchema,
  ClaimRequestSchema,
  HealthSchema,
  QuoteRequestSchema,
  QuoteSchema,
  RoutesSchema,
  SDK_VERSION,
  TransferBuildSchema,
  TransferPathSchema,
  TransferRequestSchema,
  TransferStatusSchema,
} from "@xebra/sdk";
import { type FeeProduct, parseUsdcAmount } from "@xebra/sdk/core";
import type { Gate, Guard } from "./auth";
import { ApiError } from "./errors";
import { handle } from "./http";
import {
  type DestId,
  type Pricing,
  type Service,
  type SourceId,
  isDestId,
  isSourceId,
} from "./service";
import { buildToWire, claimToWire, quoteToWire, routesToWire, statusToWire } from "./wire";

/**
 * The `/v1` handlers, built over a service so tests can drive them with fakes. The route files in
 * `app/v1` are one line each over `v1` from `lib/api/instance.ts`.
 *
 * `guard` identifies the caller and counts them (`lib/api/auth.ts`); every handler goes through it
 * before it reads a parameter or a body.
 */

function units(raw: string): bigint {
  // The schema has already checked the shape; this cannot be null, but a null is not let through.
  const v = parseUsdcAmount(raw);
  if (v === null) throw new ApiError("invalid_amount", "amount: must be more than zero.");
  return v;
}

function route(from: string, to: string): { from: SourceId; to: DestId } {
  if (!isSourceId(from) || !isDestId(to)) {
    throw new ApiError("route_unavailable", `Xebra does not send from ${from} to ${to}.`, {
      from,
      to,
    });
  }
  return { from, to };
}

/**
 * Who is asking and for what, for Xebra's fee table. The partner is the id of the caller's valid
 * API key, as the guard found it; a request without one is priced as anyone's, whatever it says it
 * is for.
 */
function pricingOf(product: FeeProduct | undefined, gate: Gate): Pricing {
  return { product: product ?? "transfer", partner: gate.keyId };
}

function source(chain: string): SourceId {
  if (!isSourceId(chain)) {
    throw new ApiError("invalid_request", `Transfers do not start on ${chain}.`);
  }
  return chain;
}

/**
 * What the handlers ask of the service. Narrower than `Service` so that `lib/api/instance.ts` can
 * pass one that builds the live service on first use: every member here is an async call, which a
 * wrapper can defer, and the rest of `Service` is not.
 */
export type EndpointService = Pick<
  Service,
  | "routes"
  | "solanaOpensAccount"
  | "quote"
  | "buildTransfer"
  | "transferStatus"
  | "buildClaim"
  | "coinRoutes"
  | "coinQuote"
  | "buildCoinTransfer"
  | "coinStatus"
>;

export function endpoints(service: EndpointService, guard: Guard) {
  return {
    routes: (req: Request) =>
      handle(req, {
        guard,
        from: "none",
        run: async () => {
          const r = await service.routes();
          return routesToWire(r.routes, r.stellarContractRead, await service.coinRoutes());
        },
        output: RoutesSchema,
        // Five minutes, so a client that polls is answered without running the function. A list
        // made without the contract read is short, so it is kept only briefly.
        cache: (r) =>
          r.complete
            ? "public, s-maxage=300, stale-while-revalidate=300"
            : "public, s-maxage=30, stale-while-revalidate=30",
      }),

    quote: (req: Request) =>
      handle(req, {
        guard,
        from: "query",
        input: QuoteRequestSchema,
        run: async (q, gate) => {
          // A coin other than USDC goes over LayerZero, between Stellar and an EVM chain.
          if (q.coin && q.coin !== "USDC") {
            return quoteToWire(
              (
                await service.coinQuote({
                  coin: q.coin,
                  from: q.from,
                  to: q.to,
                  amount: units(q.amount),
                  pricing: pricingOf(q.product, gate),
                  ...(q.sender ? { sender: q.sender } : {}),
                })
              ).quote,
            );
          }
          const r = route(q.from, q.to);
          // Only Solana's price depends on the recipient (opening its USDC account costs more).
          // (From Hyperliquid, Circle charges Solana one flat fee, so the recipient changes nothing.)
          const opensAccount =
            r.to === "solana" && r.from !== "hyperliquid" && q.recipient
              ? await service.solanaOpensAccount(q.recipient)
              : false;
          const priced = await service.quote({
            ...r,
            amount: units(q.amount),
            ...(q.speed ? { speed: q.speed } : {}),
            opensAccount,
            pricing: pricingOf(q.product, gate),
            // Only Hyperliquid's price depends on the sender (a first withdrawal costs 1 USDC).
            ...(r.from === "hyperliquid" && q.sender ? { sender: q.sender } : {}),
          });
          return quoteToWire(priced.quote);
        },
        output: QuoteSchema,
      }),

    createTransfer: (req: Request) =>
      handle(req, {
        guard,
        from: "body",
        input: TransferRequestSchema,
        run: async (r, gate) =>
          r.coin && r.coin !== "USDC"
            ? buildToWire(
                await service.buildCoinTransfer({
                  coin: r.coin,
                  from: r.from,
                  to: r.to,
                  amount: units(r.amount),
                  sender: r.sender,
                  recipient: r.recipient,
                  ...(r.maxTotalFee !== undefined
                    ? { maxTotalFee: parseUsdcAmount(r.maxTotalFee) ?? 0n }
                    : {}),
                  pricing: pricingOf(r.product, gate),
                }),
              )
            : buildToWire(
                await service.buildTransfer({
                  ...route(r.from, r.to),
                  amount: units(r.amount),
                  sender: r.sender,
                  recipient: r.recipient,
                  ...(r.speed ? { speed: r.speed } : {}),
                  ...(r.maxTotalFee !== undefined
                    ? { maxTotalFee: parseUsdcAmount(r.maxTotalFee) ?? 0n }
                    : {}),
                  pricing: pricingOf(r.product, gate),
                  ...(r.signatureChainId !== undefined
                    ? { signatureChainId: r.signatureChainId }
                    : {}),
                }),
              ),
        output: TransferBuildSchema,
      }),

    getTransfer: (req: Request, params: { chain: string; tx: string }) => {
      const coin = new URL(req.url).searchParams.get("coin");
      return handle(req, {
        guard,
        from: "params",
        params,
        input: TransferPathSchema,
        run: async (p) =>
          statusToWire(
            // `?coin=` names a LayerZero send; without it the hash is a Circle burn.
            coin && coin !== "USDC"
              ? await service.coinStatus({ chain: p.chain, tx: p.tx, coin })
              : await service.transferStatus({ chain: source(p.chain), tx: p.tx }),
          ),
        output: TransferStatusSchema,
      });
    },

    createClaim: (req: Request) =>
      handle(req, {
        guard,
        from: "body",
        input: ClaimRequestSchema,
        run: async (c) =>
          claimToWire(
            await service.buildClaim({
              chain: source(c.chain),
              tx: c.tx,
              payer: c.payer,
              ...(c.recipientOwner ? { recipientOwner: c.recipientOwner } : {}),
            }),
          ),
        output: ClaimBuildSchema,
      }),

    health: (req: Request) =>
      handle(req, {
        guard,
        from: "none",
        run: async () => ({ status: "ok" as const, version: SDK_VERSION }),
        output: HealthSchema,
        cache: "no-store",
      }),
  };
}

export type Endpoints = ReturnType<typeof endpoints>;
