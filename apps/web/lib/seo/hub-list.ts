/**
 * The hub pages: everything about one chain, one way. Kept apart from what they say
 * (`hubs.ts`), so the footer and home page can link them without carrying the text.
 */
export const HUBS = [
  { path: "/usdc-to-stellar", label: "USDC to Stellar", end: "to", chain: "stellar" },
  { path: "/usdc-from-stellar", label: "USDC from Stellar", end: "from", chain: "stellar" },
  { path: "/usdc-to-sui", label: "USDC to Sui", end: "to", chain: "sui" },
  { path: "/usdc-from-sui", label: "USDC from Sui", end: "from", chain: "sui" },
  { path: "/usdc-from-solana", label: "USDC from Solana", end: "from", chain: "solana" },
  { path: "/usdc-from-aptos", label: "USDC from Aptos", end: "from", chain: "aptos" },
] as const;

export type Hub = (typeof HUBS)[number];

/** The hubs a route belongs under: Stellar to Sui is under two. */
export function hubsFor(route: { from: string; to: string }): Hub[] {
  return HUBS.filter((hub) => route[hub.end] === hub.chain);
}

/** The hubs that have at least one of these routes, which are the ones with a page. */
export function hubsWith(routes: ReadonlyArray<{ from: string; to: string }>): Hub[] {
  return HUBS.filter((hub) => routes.some((r) => r[hub.end] === hub.chain));
}
