"use client";

import { useEffect, useState } from "react";
import { solanaUsdcBalance } from "./solana-balance";

const ROUTE = { aptos: "/api/aptos/balance", sui: "/api/sui-stellar/balance" } as const;

async function readThroughServer(chain: keyof typeof ROUTE, owner: string): Promise<bigint | null> {
  try {
    const r = await fetch(`${ROUTE[chain]}?owner=${encodeURIComponent(owner)}`, {
      cache: "no-store",
    });
    if (!r.ok) return null;
    const body = (await r.json()) as { usdc?: unknown };
    return typeof body.usdc === "string" && /^\d+$/.test(body.usdc) ? BigInt(body.usdc) : null;
  } catch {
    return null;
  }
}

/**
 * The USDC the connected wallet holds on the source chain, in base units, for "Balance … · Max".
 * Null while unread, when no wallet is connected, while `paused` (a transfer on screen), and when
 * the read failed: then no line shows, never a guessed figure.
 */
export function useUsdcBalance(
  chain: "solana" | "aptos" | "sui",
  owner: string | null,
  paused = false,
): bigint | null {
  const [balance, setBalance] = useState<bigint | null>(null);
  useEffect(() => {
    setBalance(null);
    if (!owner || paused) return;
    let live = true;
    const read = chain === "solana" ? solanaUsdcBalance(owner) : readThroughServer(chain, owner);
    void read.then((b) => {
      if (live) setBalance(b);
    });
    return () => {
      live = false;
    };
  }, [chain, owner, paused]);
  return balance;
}
