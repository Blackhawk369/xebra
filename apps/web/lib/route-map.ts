/**
 * What the send screen's From and To lists offer, in what order, and what a pick does.
 *
 * The map is built from the live config (`components/bridge/home-client.tsx`): each source the
 * deployment can send from, with the chains it reaches. Nothing here is a constant list of chains.
 *
 * Options that cannot work are left out of a list, never shown greyed out. Picking the chain that
 * sits on the other side swaps the two when the reverse route exists; otherwise To moves to the
 * first place the new From reaches, so From and To are never the same chain.
 */

/** Source chain -> the chains it sends to, in the order the deployment lists them. */
export type RouteMap = Readonly<Record<string, readonly string[]>>;

export interface Ends {
  from: string;
  to: string;
}

const targets = (map: RouteMap, from: string): readonly string[] => map[from] ?? [];

/** The chains a list may show. From: every source. To: where From reaches, plus From when a swap would work. */
export function pickable(map: RouteMap, ends: Ends, side: "from" | "to"): string[] {
  if (side === "from") return Object.keys(map).filter((k) => targets(map, k).length > 0);
  const out = [...targets(map, ends.from)];
  if (targets(map, ends.to).includes(ends.from) && !out.includes(ends.from)) out.push(ends.from);
  return out;
}

/** The route after picking `chain` on `side`. A chain the list would not offer changes nothing. */
export function choose(map: RouteMap, ends: Ends, side: "from" | "to", chain: string): Ends {
  if (!pickable(map, ends, side).includes(chain)) return ends;
  const other = side === "from" ? ends.to : ends.from;
  // The other side's chain: swap when the reverse route exists.
  if (chain === other && targets(map, ends.to).includes(ends.from)) {
    return { from: ends.to, to: ends.from };
  }
  if (side === "to") return { from: ends.from, to: chain };
  const reach = targets(map, chain);
  return { from: chain, to: reach.includes(ends.to) ? ends.to : (reach[0] ?? ends.to) };
}

/** The order people look for chains in: where they have money, the popular ones, then A-Z. */
export const POPULAR = [
  "stellar",
  "base",
  "ethereum",
  "arbitrum",
  "solana",
  "polygon",
  "optimism",
  "sui",
] as const;

/**
 * Extra search terms per chain key: common short names, former names, and native gas token
 * symbols, so searching "optimism", "pol", "matic", "hype", "xlm", "sol", "arb", "avax", or
 * "eth" finds the expected network even when the display name uses another label.
 */
export const CHAIN_ALIASES: Readonly<Record<string, readonly string[]>> = {
  stellar: ["xlm", "lumens"],
  sui: ["sui"],
  aptos: ["apt"],
  solana: ["sol"],
  arc: ["usdc"],
  avalanche: ["avax", "c-chain"],
  optimism: ["optimism", "op", "eth"],
  arbitrum: ["arb", "arbitrum one", "eth"],
  base: ["eth"],
  polygon: ["pol", "matic", "pos"],
  unichain: ["uni", "eth"],
  codex: ["eth"],
  sonic: ["s", "ftm", "fantom"],
  worldchain: ["wld", "world", "eth"],
  monad: ["mon"],
  sei: ["sei"],
  xdc: ["xdc", "xinfin"],
  hyperevm: ["hype", "hyperliquid"],
  hyperliquid: ["hype", "hypercore"],
  ethereum: ["eth", "mainnet"],
  linea: ["eth"],
  plume: ["plume"],
  edge: ["edge"],
  cronos: ["cro"],
  plasma: ["xpl"],
  xlayer: ["okb", "xlayer"],
  injective: ["inj"],
  morph: ["eth"],
  pharos: ["pharos"],
  ink: ["eth"],
  mantle: ["mnt"],
  berachain: ["bera"],
  flare: ["flr"],
  rootstock: ["rsk", "rbtc", "btc"],
  megaeth: ["mega"],
  conflux: ["cfx"],
  stable: ["stable"],
  tempo: ["tempo"],
};

export interface ChainGroup {
  title: "Your money" | "Popular" | "All networks";
  keys: string[];
}

export function chainGroups(
  keys: readonly string[],
  opts: {
    names: Readonly<Record<string, string>>;
    aliases?: Readonly<Record<string, readonly string[]>>;
    balances?: Readonly<Record<string, number>>;
    query: string;
  },
): ChainGroup[] {
  const q = opts.query.trim().toLowerCase();
  const name = (k: string) => opts.names[k] ?? k;
  const aliases = opts.aliases ?? CHAIN_ALIASES;
  const matches = (k: string) => {
    if (!q) return true;
    if (name(k).toLowerCase().includes(q)) return true;
    return (aliases[k] ?? []).some((alias) => alias.toLowerCase().includes(q));
  };
  const shown = keys.filter(matches);
  const bal = opts.balances ?? {};
  const mine = shown.filter((k) => (bal[k] ?? 0) > 0).sort((a, b) => (bal[b] ?? 0) - (bal[a] ?? 0));
  const popular = POPULAR.filter((k) => shown.includes(k) && !mine.includes(k));
  const rest = shown
    .filter((k) => !mine.includes(k) && !(popular as readonly string[]).includes(k))
    .sort((a, b) => name(a).localeCompare(name(b)));
  const groups: ChainGroup[] = [
    { title: "Your money", keys: mine },
    { title: "Popular", keys: [...popular] },
    { title: "All networks", keys: rest },
  ];
  return groups.filter((g) => g.keys.length > 0);
}
