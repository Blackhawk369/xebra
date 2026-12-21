import { EVM_CHAINS, isEvmChainId } from "@xebra/sdk/core";
import { useEffect, useMemo, useState } from "react";
import { readHyperliquidBalances } from "./hyperliquid/client";
import { type ChainGroup, POPULAR, chainGroups } from "./route-map";
import { solanaUsdcBalance } from "./solana-balance";
import { STELLAR_USDC, fetchStellarAccount } from "./stellar-can-hold";
import type { Connection, Family } from "./wallets/types";

/**
 * Reads USDC balances across the source chains a connected wallet can send from, so the From
 * picker can show "Your money" (largest first).
 *
 * Only public RPC endpoints and the same server balance routes the send forms already use are
 * queried (no new keys, no server secrets). Reads are concurrency-limited so opening or mounting
 * the page never fires one request per chain all at once, and any failed read is omitted rather
 * than turned into zero.
 */

export const DEFAULT_BALANCE_CONCURRENCY = 4;
const RPC_TIMEOUT_MS = 5_000;

export type BalanceReading = number | null | undefined;
export type BalanceReader = (chain: string, signal?: AbortSignal) => Promise<number | null>;

/** Orders chains so popular ones are read first, preserving relative order for the rest. */
export function prioritizeSources(sources: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const s of sources) {
    if (!seen.has(s)) {
      seen.add(s);
      unique.push(s);
    }
  }
  const popular = POPULAR.filter((k) => seen.has(k));
  const popularSet = new Set<string>(popular);
  const rest = unique.filter((k) => !popularSet.has(k));
  return [...popular, ...rest];
}

/**
 * Keeps only known, finite, non-negative balances. Failed or unread chains (`null`, `undefined`,
 * `NaN`) are omitted so a failed read is never recorded as `0`.
 */
export function mergeChainBalances(
  readings: Readonly<Record<string, BalanceReading>>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [chain, value] of Object.entries(readings)) {
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
      out[chain] = value;
    }
  }
  return out;
}

/** Merges raw balance readings (where `null` means failed) into `chainGroups` for the From list. */
export function mergeBalancesIntoGroups(
  keys: readonly string[],
  readings: Readonly<Record<string, BalanceReading>>,
  opts: { names: Readonly<Record<string, string>>; query: string },
): ChainGroup[] {
  return chainGroups(keys, {
    names: opts.names,
    balances: mergeChainBalances(readings),
    query: opts.query,
  });
}

/**
 * Runs balance reads with a strict in-flight concurrency cap. Individual read failures resolve to
 * omitted entries rather than failing the batch or writing `0`.
 */
export async function readSourceBalancesBatched(
  sources: readonly string[],
  read: BalanceReader,
  opts: {
    concurrency?: number;
    signal?: AbortSignal;
    onUpdate?: (balances: Record<string, number>) => void;
  } = {},
): Promise<Record<string, number>> {
  const queue = prioritizeSources(sources);
  const limit = Math.max(
    1,
    Math.min(opts.concurrency ?? DEFAULT_BALANCE_CONCURRENCY, queue.length || 1),
  );
  const raw: Record<string, BalanceReading> = {};
  let cursor = 0;

  const worker = async () => {
    while (cursor < queue.length && !opts.signal?.aborted) {
      const chain = queue[cursor++];
      if (!chain) break;
      try {
        const value = await read(chain, opts.signal);
        if (opts.signal?.aborted) return;
        if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
          raw[chain] = value;
          opts.onUpdate?.(mergeChainBalances(raw));
        }
      } catch {
        // Failed read stays omitted; never record 0 as if known.
      }
    }
  };

  await Promise.all(Array.from({ length: limit }, () => worker()));
  return mergeChainBalances(raw);
}

const unitsToUsdc = (units: bigint): number => Number(units) / 1e6;

function encodeBalanceOf(address: string): `0x${string}` {
  const clean = address.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  return `0x70a08231${clean}`;
}

function combineSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(RPC_TIMEOUT_MS);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

async function readEvmUsdcBalance(
  rpcUrl: string,
  usdcAddress: string,
  owner: string,
  signal?: AbortSignal,
): Promise<number | null> {
  const r = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_call",
      params: [{ to: usdcAddress, data: encodeBalanceOf(owner) }, "latest"],
    }),
    cache: "no-store",
    signal: combineSignal(signal),
  });
  if (!r.ok) return null;
  const body = (await r.json()) as { result?: unknown; error?: unknown };
  if (body.error || typeof body.result !== "string" || !/^0x[0-9a-fA-F]+$/.test(body.result)) {
    return null;
  }
  return unitsToUsdc(BigInt(body.result));
}

async function readStellarUsdcBalance(owner: string, signal?: AbortSignal): Promise<number | null> {
  // Read lazily so unit tests importing the pure helpers do not evaluate env.ts at import time.
  const { env } = await import("./env");
  const account = await fetchStellarAccount(env.horizonUrl, owner, fetch, combineSignal(signal));
  if (account === null) return 0;
  const asset = STELLAR_USDC[env.network];
  const line = account.balances.find(
    (b) =>
      b.asset_type !== "native" && b.asset_code === asset.code && b.asset_issuer === asset.issuer,
  );
  if (!line) return 0;
  const n = Number(line.balance);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

async function readServerRouteBalance(
  route: string,
  owner: string,
  signal?: AbortSignal,
): Promise<number | null> {
  const r = await fetch(`${route}?owner=${encodeURIComponent(owner)}`, {
    cache: "no-store",
    signal: combineSignal(signal),
  });
  if (!r.ok) return null;
  const body = (await r.json()) as { usdc?: unknown };
  return typeof body.usdc === "string" && /^\d+$/.test(body.usdc)
    ? unitsToUsdc(BigInt(body.usdc))
    : null;
}

/** Builds a per-chain reader for the currently connected wallets. */
function makeReader(connections: Partial<Record<Family, Connection>>): {
  chainsFor: (sources: readonly string[]) => string[];
  read: BalanceReader;
} {
  const stellar = connections.stellar?.address ?? null;
  const solana = connections.solana?.address ?? null;
  const sui = connections.sui?.address ?? null;
  const aptos = connections.aptos?.address ?? null;
  const evm = connections.evm?.address ?? null;

  const canRead = (chain: string): boolean => {
    if (chain === "stellar") return stellar !== null;
    if (chain === "solana") return solana !== null;
    if (chain === "sui") return sui !== null;
    if (chain === "aptos") return aptos !== null;
    if (chain === "hyperliquid") return evm !== null;
    if (isEvmChainId(chain)) return evm !== null;
    return false;
  };

  const read: BalanceReader = async (chain, signal) => {
    if (chain === "stellar" && stellar) return readStellarUsdcBalance(stellar, signal);
    if (chain === "solana" && solana) {
      const units = await solanaUsdcBalance(solana);
      return units === null ? null : unitsToUsdc(units);
    }
    if (chain === "sui" && sui)
      return readServerRouteBalance("/api/sui-stellar/balance", sui, signal);
    if (chain === "aptos" && aptos)
      return readServerRouteBalance("/api/aptos/balance", aptos, signal);
    if (chain === "hyperliquid" && evm) {
      const b = await readHyperliquidBalances(evm);
      return b === null ? null : unitsToUsdc(b.perps + b.spot);
    }
    if (isEvmChainId(chain) && evm) {
      const cfg = EVM_CHAINS[chain];
      return readEvmUsdcBalance(cfg.rpcUrl, cfg.usdcAddress, evm, signal);
    }
    return null;
  };

  return {
    chainsFor: (sources) => sources.filter(canRead),
    read,
  };
}

/**
 * Batched USDC balances across connected wallets for `<SendTiles balances={...} />`.
 * Returns `undefined` when no wallet is connected or no positive balance is known yet.
 */
export function useSourceBalances(
  sources: readonly string[],
  connections: Partial<Record<Family, Connection>>,
  paused = false,
): Readonly<Record<string, number>> | undefined {
  const [balances, setBalances] = useState<Record<string, number>>({});

  const sourcesKey = sources.join(",");
  const walletKey = useMemo(
    () =>
      [
        connections.stellar?.address ?? "",
        connections.solana?.address ?? "",
        connections.sui?.address ?? "",
        connections.aptos?.address ?? "",
        connections.evm?.address ?? "",
      ].join("|"),
    [
      connections.stellar?.address,
      connections.solana?.address,
      connections.sui?.address,
      connections.aptos?.address,
      connections.evm?.address,
    ],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by serialized sources + wallet addresses
  useEffect(() => {
    if (paused) return;
    const { chainsFor, read } = makeReader(connections);
    const readable = chainsFor(sources);
    if (readable.length === 0) {
      setBalances({});
      return;
    }

    const controller = new AbortController();
    setBalances({});
    void readSourceBalancesBatched(readable, read, {
      concurrency: DEFAULT_BALANCE_CONCURRENCY,
      signal: controller.signal,
      onUpdate: (next) => {
        if (!controller.signal.aborted) setBalances(next);
      },
    });

    return () => {
      controller.abort();
    };
  }, [sourcesKey, walletKey, paused]);

  return Object.keys(balances).length > 0 ? balances : undefined;
}
