/**
 * Display-only metadata for coins shown in pages, pickers, and error messages.
 *
 * Intentionally excludes contract addresses, decimals, and chain lists: routing and on-chain
 * configuration live in the SDK / core PRs.
 */

export interface CoinDisplay {
  /** Canonical ticker symbol (e.g. "USDC", "USDT0", "PYUSD", "USDe"). */
  symbol: string;
  /** Full human-readable name. */
  name: string;
  /** Issuing organization or protocol. */
  issuer: string;
  /** Official issuer website. */
  issuerSite: string;
  /**
   * Public logo path under `apps/web/public/`, set only once the issuer's own file is in
   * `public/tokens/`. Without one, `CoinLogo` draws the coin's initial, never another coin's logo.
   */
  logoPath?: string;
  /** One-line plain description of what the coin is. */
  summary: string;
}

export const COINS: readonly CoinDisplay[] = [
  {
    // Source: https://www.circle.com/usdc
    symbol: "USDC",
    name: "USD Coin",
    issuer: "Circle",
    issuerSite: "https://www.circle.com/usdc",
    logoPath: "/tokens/usdc.svg",
    summary: "Dollar-backed stablecoin issued by Circle and moved natively over CCTP.",
  },
  {
    // Source: https://usdt0.to
    symbol: "USDT0",
    name: "USDT0",
    issuer: "Everdawn Labs / Tether",
    issuerSite: "https://usdt0.to",
    summary: "Omnichain deployment of Tether's USDt moving across chains via LayerZero OFT.",
  },
  {
    // Source: https://www.paypal.com/us/digital-wallet/manage-money/crypto/pyusd
    symbol: "PYUSD",
    name: "PayPal USD",
    issuer: "Paxos / PayPal",
    issuerSite: "https://www.paypal.com/us/digital-wallet/manage-money/crypto/pyusd",
    logoPath: "/tokens/pyusd.svg",
    summary: "Dollar-backed stablecoin issued by Paxos Trust Company for PayPal.",
  },
  {
    // Source: https://ethena.fi
    symbol: "USDe",
    name: "Ethena USDe",
    issuer: "Ethena Labs",
    issuerSite: "https://ethena.fi",
    summary: "Crypto-native synthetic dollar protocol token issued by Ethena.",
  },
  {
    // Source: https://globaldollar.com
    symbol: "USDG",
    name: "Global Dollar",
    issuer: "Paxos / Global Dollar Network",
    issuerSite: "https://globaldollar.com",
    summary: "Dollar-backed stablecoin issued by Paxos for the Global Dollar Network.",
  },
  {
    // Source: https://www.agora.finance
    symbol: "AUSD",
    name: "AUSD",
    issuer: "Agora",
    issuerSite: "https://www.agora.finance",
    summary: "Dollar-backed stablecoin issued by Agora.",
  },
] as const;

export const COINS_BY_SYMBOL: Readonly<Record<string, CoinDisplay>> = Object.fromEntries(
  COINS.map((c) => [c.symbol, c]),
);

export function coinDisplay(symbol: string): CoinDisplay | undefined {
  return COINS_BY_SYMBOL[symbol];
}
