import { solanaAddressToBytes32 } from "@xebra/sdk/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  USDC_MINT_MAINNET,
  deriveAssociatedTokenAccount,
  resolveRecipient,
} from "./solana-recipient";

/**
 * Mainnet Solana wallet -> USDC associated token account (ATA) vectors verified on-chain
 * against Solana mainnet USDC mint `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`.
 *
 * - toly.sol
 *   owner: https://explorer.solana.com/address/86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY
 *   ATA:   https://explorer.solana.com/address/9SHQTA66Ekh7ZgMnKWsjxXk6DwXku8przs45E8bcEe38
 * - Binance 2
 *   owner: https://explorer.solana.com/address/5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9
 *   ATA:   https://explorer.solana.com/address/FzbcyEZ9m8xjtergWgWDq7mfPoHEbboBF791B6cTpzbq
 * - Coinbase 2
 *   owner: https://explorer.solana.com/address/H8sMJSCQxfKiFTCfDR3DUMLPwcRbM61LGFJ8N4dK3WjS
 *   ATA:   https://explorer.solana.com/address/7dQmths1cyCQ4xaC5KcVfXz4BvVWtnHc3hcgnfnE1PBx
 * - Kraken
 *   owner: https://explorer.solana.com/address/FWznbcNXWQuHTawe9RxvQ2LdCENssh12dsznf4RiouN5
 *   ATA:   https://explorer.solana.com/address/DD7nZPcgbhfM7qMG33iuKJ3in8U3wbUzVnheB5ob27pf
 */
const MAINNET_USDC_VECTORS = [
  {
    label: "toly.sol",
    owner: "86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY",
    tokenAccount: "9SHQTA66Ekh7ZgMnKWsjxXk6DwXku8przs45E8bcEe38",
  },
  {
    label: "Binance 2",
    owner: "5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9",
    tokenAccount: "FzbcyEZ9m8xjtergWgWDq7mfPoHEbboBF791B6cTpzbq",
  },
  {
    label: "Coinbase 2",
    owner: "H8sMJSCQxfKiFTCfDR3DUMLPwcRbM61LGFJ8N4dK3WjS",
    tokenAccount: "7dQmths1cyCQ4xaC5KcVfXz4BvVWtnHc3hcgnfnE1PBx",
  },
  {
    label: "Kraken",
    owner: "FWznbcNXWQuHTawe9RxvQ2LdCENssh12dsznf4RiouN5",
    tokenAccount: "DD7nZPcgbhfM7qMG33iuKJ3in8U3wbUzVnheB5ob27pf",
  },
] as const;

describe("deriveAssociatedTokenAccount", () => {
  it.each(MAINNET_USDC_VECTORS)(
    "derives the mainnet USDC ATA for $label",
    async ({ owner, tokenAccount }) => {
      const derived = await deriveAssociatedTokenAccount(owner);
      expect(derived).toBe(tokenAccount);
      expect(derived).not.toBe(owner);

      const explicitMint = await deriveAssociatedTokenAccount(owner, USDC_MINT_MAINNET);
      expect(explicitMint).toBe(tokenAccount);
    },
  );
});

describe("resolveRecipient", () => {
  const sample = MAINNET_USDC_VECTORS[0];

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("parses an 'exists' (account exists) answer", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ tokenAccount: sample.tokenAccount, status: "exists" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await resolveRecipient(sample.owner);

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/recipient?owner=${encodeURIComponent(sample.owner)}`,
      { cache: "no-store" },
    );
    expect(res).toEqual({
      ownerAddress: sample.owner,
      tokenAccount: sample.tokenAccount,
      tokenAccountBytes: solanaAddressToBytes32(sample.tokenAccount),
      status: "exists",
    });
    expect(res.tokenAccountBytes).toHaveLength(32);
  });

  it("parses a 'missing' (account does not exist) answer", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            tokenAccount: sample.tokenAccount,
            status: "missing",
            reason: "address exists but is not an SPL token account",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    const res = await resolveRecipient(sample.owner);
    expect(res.status).toBe("missing");
    expect(res.tokenAccount).toBe(sample.tokenAccount);
    expect(res.reason).toBe("address exists but is not an SPL token account");
  });

  it("parses an 'unknown' lookup failure answer and defaults missing status to 'unknown'", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            tokenAccount: sample.tokenAccount,
            status: "unknown",
            reason: "Solana RPC returned an error",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    const res = await resolveRecipient(sample.owner);
    expect(res.status).toBe("unknown");
    expect(res.reason).toBe("Solana RPC returned an error");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ tokenAccount: sample.tokenAccount }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const defaulted = await resolveRecipient(sample.owner);
    expect(defaulted.status).toBe("unknown");
  });

  it("rejects on an unreadable reply (non-JSON HTML or empty body)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("<html><body>502 Bad Gateway</body></html>", {
          status: 502,
          headers: { "Content-Type": "text/html" },
        }),
      ),
    );
    await expect(resolveRecipient(sample.owner)).rejects.toThrow(
      "Could not resolve the recipient (502)",
    );

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 200 })));
    await expect(resolveRecipient(sample.owner)).rejects.toThrow(
      "Could not resolve the recipient (200)",
    );
  });

  it("surfaces API error messages on 4xx/5xx JSON replies or missing tokenAccount", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: "not a valid Solana address" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    await expect(resolveRecipient("not-a-pubkey")).rejects.toThrow("not a valid Solana address");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ status: "unknown" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    await expect(resolveRecipient(sample.owner)).rejects.toThrow(
      "Could not resolve the recipient (200)",
    );
  });
});
