import { cn } from "../ui/cn";

/**
 * Each chain's own mark, as the chain publishes it.
 *
 * These used to be redrawn abstractions in a single stroke weight, to keep the monochrome plate
 * monochrome. People do not recognise an abstraction of a chain; they recognise its logo, and on a
 * screen that moves money the recognition is worth more than the palette. Each mark sits in a round
 * (Arc: rounded-square, as its icon is drawn) tile so different backgrounds read as a row of
 * badges instead of stray rectangles.
 *
 * Files are 96px WebPs (with PNG copies kept beside them for OG image generation) in
 * /public/chains, sized for a 24px slot at 2x. Sources: Arc from arc.network's own site icon;
 * Unichain, Codex, World Chain and Ink from DefiLlama's chain icons; every other chain (Aptos
 * included) from the Trust Wallet assets repository.
 */
export type Chain =
  | "stellar"
  | "sui"
  | "aptos"
  | "solana"
  | "arc"
  | "avalanche"
  | "optimism"
  | "arbitrum"
  | "base"
  | "polygon"
  | "unichain"
  | "codex"
  | "sonic"
  | "worldchain"
  | "monad"
  | "sei"
  | "xdc"
  | "hyperevm"
  /** Hyperliquid's own ledger (HyperCore), a source only; drawn with Hyperliquid's mark. */
  | "hyperliquid"
  | "ethereum"
  | "linea"
  | "plume"
  | "edge"
  | "cronos"
  | "plasma"
  | "xlayer"
  | "injective"
  | "morph"
  | "pharos"
  | "ink"
  | "mantle"
  | "berachain"
  | "flare"
  | "rootstock"
  | "megaeth"
  | "conflux"
  | "stable"
  | "tempo";

const SRC: Record<Chain, string> = {
  stellar: "/chains/stellar.webp",
  sui: "/chains/sui.webp",
  aptos: "/chains/aptos.webp",
  solana: "/chains/solana.webp",
  arc: "/chains/arc.webp",
  avalanche: "/chains/avalanche.webp",
  optimism: "/chains/optimism.webp",
  arbitrum: "/chains/arbitrum.webp",
  base: "/chains/base.webp",
  polygon: "/chains/polygon.webp",
  unichain: "/chains/unichain.webp",
  codex: "/chains/codex.webp",
  sonic: "/chains/sonic.webp",
  worldchain: "/chains/worldchain.webp",
  monad: "/chains/monad.webp",
  sei: "/chains/sei.webp",
  xdc: "/chains/xdc.webp",
  hyperevm: "/chains/hyperevm.webp",
  hyperliquid: "/chains/hyperevm.webp",
  ethereum: "/chains/ethereum.webp",
  linea: "/chains/linea.webp",
  plume: "/chains/plume.webp",
  edge: "/chains/edge.webp",
  cronos: "/chains/cronos.webp",
  plasma: "/chains/plasma.webp",
  xlayer: "/chains/xlayer.webp",
  injective: "/chains/injective.webp",
  morph: "/chains/morph.webp",
  pharos: "/chains/pharos.webp",
  ink: "/chains/ink.webp",
  mantle: "/chains/mantle.webp",
  berachain: "/chains/berachain.webp",
  flare: "/chains/flare.webp",
  rootstock: "/chains/rootstock.webp",
  megaeth: "/chains/megaeth.webp",
  conflux: "/chains/conflux.webp",
  stable: "/chains/stable.webp",
  tempo: "/chains/tempo.webp",
};

export function ChainGlyph({ chain, className }: { chain: Chain; className?: string }) {
  return (
    <img
      src={SRC[chain]}
      alt=""
      width={24}
      height={24}
      aria-hidden="true"
      draggable={false}
      className={cn(
        "h-5 w-5 shrink-0 select-none object-cover",
        chain === "arc" ? "rounded-[22%]" : "rounded-full",
        className,
      )}
    />
  );
}

export const CHAIN_NAMES: Record<Chain, string> = {
  stellar: "Stellar",
  sui: "Sui",
  aptos: "Aptos",
  solana: "Solana",
  arc: "Arc",
  avalanche: "Avalanche",
  optimism: "OP Mainnet",
  arbitrum: "Arbitrum",
  base: "Base",
  polygon: "Polygon",
  unichain: "Unichain",
  codex: "Codex",
  sonic: "Sonic",
  worldchain: "World Chain",
  monad: "Monad",
  sei: "Sei",
  xdc: "XDC",
  hyperevm: "HyperEVM",
  hyperliquid: "Hyperliquid",
  ethereum: "Ethereum",
  linea: "Linea",
  plume: "Plume",
  edge: "EDGE",
  cronos: "Cronos",
  plasma: "Plasma",
  xlayer: "X Layer",
  injective: "Injective",
  morph: "Morph",
  pharos: "Pharos",
  ink: "Ink",
  mantle: "Mantle",
  berachain: "Berachain",
  flare: "Flare",
  rootstock: "Rootstock",
  megaeth: "MegaETH",
  conflux: "Conflux",
  stable: "Stable",
  tempo: "Tempo",
};
