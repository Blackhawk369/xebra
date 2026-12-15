import { deriveAssociatedTokenAccount } from "./solana-recipient";

/**
 * The USDC a Solana wallet holds, for "Balance … · Max" under the amount. Read in the browser
 * through the same RPC proxy as the claim flow (`/api/solana-rpc`, `getAccountInfo` only), from
 * the wallet's USDC token account: no account means it holds none.
 */

/** The amount field of an SPL token account (mint 32 bytes, owner 32, then a little-endian u64). */
export function tokenAccountAmount(data: Uint8Array): bigint | null {
  if (data.length < 72) return null;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(64, true);
}

/** USDC base units the wallet holds, or null when it could not be read (then no line is shown). */
export async function solanaUsdcBalance(owner: string): Promise<bigint | null> {
  try {
    const { Connection, PublicKey } = await import("@solana/web3.js");
    // Read here, not at import: the env module refuses to load without the deployment's values.
    const { env } = await import("./env");
    const ata = await deriveAssociatedTokenAccount(owner, env.usdcSolanaMint);
    const rpc = new Connection(new URL("/api/solana-rpc", window.location.origin).toString(), {
      commitment: "confirmed",
    });
    const info = await rpc.getAccountInfo(new PublicKey(ata));
    if (!info) return 0n;
    return tokenAccountAmount(info.data);
  } catch {
    return null;
  }
}
