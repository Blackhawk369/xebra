/**
 * Can this Stellar account hold the token it is about to be sent?
 *
 * Asked as soon as an address is entered, before anything is signed. A Stellar account receives
 * an issued token (USDC, EURC...) only through a trustline the account itself added, and only the
 * account's owner can add one. So a send to an account without it cannot land, and Xebra does not
 * hold the money in between: the check blocks Continue instead.
 *
 * It reads the account from Horizon: one public GET, no wallet needed. A muxed M... address is
 * read as the G... account it belongs to (the caller passes that account).
 */

export interface StellarAsset {
  code: string;
  /** Null for XLM, which needs no trustline. */
  issuer: string | null;
}

/** Circle's USDC on Stellar. */
export const STELLAR_USDC = {
  mainnet: { code: "USDC", issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN" },
  testnet: { code: "USDC", issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5" },
} as const satisfies Record<string, StellarAsset>;

/** USDT0 (LayerZero OFT) on Stellar mainnet (`docs/usdt0-layerzero.md`). */
export const STELLAR_USDT0 = {
  mainnet: { code: "USDT0", issuer: "GATISXX6BZ6NC7IKQBY37CJD4SOZL3CYZJWXEDG6JVIY4WBS6KXJHN6Q" },
} as const satisfies Record<string, StellarAsset>;

interface HorizonBalance {
  asset_type: string;
  asset_code?: string;
  asset_issuer?: string;
  balance: string;
  limit?: string;
  is_authorized?: boolean;
}

/** The part of Horizon's account record this reads. Null: the account does not exist. */
export type HorizonAccount = { balances: HorizonBalance[] } | null;

export type Hold = "yes" | "inactive" | "no-trustline" | "not-authorised" | "limit";

export interface Holdings {
  exists: boolean;
  tokens: Record<string, Hold>;
}

/** Per token: whether `account` can receive it, and `amount` of it when one is given. */
export function canHold(
  account: HorizonAccount,
  assets: readonly StellarAsset[],
  amount?: number,
): Holdings {
  const tokens: Record<string, Hold> = {};
  for (const a of assets) {
    if (!account) {
      tokens[a.code] = "inactive";
      continue;
    }
    if (a.issuer === null) {
      tokens[a.code] = "yes";
      continue;
    }
    const line = account.balances.find(
      (b) => b.asset_type !== "native" && b.asset_code === a.code && b.asset_issuer === a.issuer,
    );
    if (!line) tokens[a.code] = "no-trustline";
    else if (line.is_authorized === false) tokens[a.code] = "not-authorised";
    else if (
      amount !== undefined &&
      line.limit !== undefined &&
      Number(line.limit) - Number(line.balance) < amount
    ) {
      tokens[a.code] = "limit";
    } else tokens[a.code] = "yes";
  }
  return { exists: account !== null, tokens };
}

export interface Verdict {
  ok: boolean;
  kind: Hold;
  message: string;
}

/** One line for the screen: what the address can take, or why the send is blocked. */
export function receiveVerdict(h: Holdings, token: string): Verdict {
  const kind: Hold = h.exists ? (h.tokens[token] ?? "no-trustline") : "inactive";
  switch (kind) {
    case "yes":
      return { ok: true, kind, message: `Can receive ${token}` };
    case "inactive":
      return {
        ok: false,
        kind,
        message: "This Stellar address isn't active yet. Ask them to activate their wallet first.",
      };
    case "not-authorised":
      return {
        ok: false,
        kind,
        message: `This Stellar address can't receive ${token} right now: its ${token} has been switched off by the issuer.`,
      };
    case "limit":
      return {
        ok: false,
        kind,
        message: `This Stellar address has a ${token} limit too low for this amount. Send less, or ask them to raise it.`,
      };
    default:
      return {
        ok: false,
        kind,
        message: `This Stellar address can't receive ${token} yet. Ask them to add ${token} in their wallet first.`,
      };
  }
}

/** The plain request "Copy a message for them" puts on the clipboard. Never a payment link. */
export function askMessage(kind: Hold, token: string): string {
  if (kind === "inactive") {
    const add = token === "XLM" ? "" : ` and add ${token}`;
    return `Hi, please activate your Stellar wallet (it needs a little XLM)${add}, so I can send you money with Xebra.`;
  }
  return `Hi, please add ${token} to your Stellar wallet so I can send you money with Xebra.`;
}

/** Horizon's account record. Null on 404; any other failure throws, so a failed check is never a verdict. */
export async function fetchStellarAccount(
  horizonUrl: string,
  account: string,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<HorizonAccount> {
  const r = await fetcher(`${horizonUrl.replace(/\/+$/, "")}/accounts/${account}`, {
    cache: "no-store",
    ...(signal ? { signal } : {}),
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Horizon answered ${r.status}`);
  const body = (await r.json()) as { balances?: HorizonBalance[] };
  return { balances: Array.isArray(body.balances) ? body.balances : [] };
}
