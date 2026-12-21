import { candidateSlugs } from "./routes";

interface OgText {
  eyebrow: string;
  title: string;
  sub: string;
}

/**
 * What each page's link-preview image says (`app/og/[...path]/route.tsx`). Route pages are drawn
 * from their two chains instead.
 */
export const OG_PAGES: Record<string, OgText> & { home: OgText } = {
  home: {
    eyebrow: "Native USDC · Circle CCTP",
    title: "Burned here. Minted there.",
    sub: "Native USDC between Stellar, Sui, Solana, Aptos and EVM chains.",
  },
  "how-it-works": {
    eyebrow: "How it works",
    title: "Burn, attest, mint.",
    sub: "Circle burns USDC on one chain and mints it on the other.",
  },
  fees: {
    eyebrow: "Fees",
    title: "One fee, shown before you sign.",
    sub: "Circle's delivery fee is paid out of ours, not on top.",
  },
  routes: {
    eyebrow: "Routes",
    title: "Every route, one page each.",
    sub: "Stellar, Sui, Solana, Aptos, Arc and more than twenty EVM chains.",
  },
  security: {
    eyebrow: "Security",
    title: "Contracts, custody, limits.",
    sub: "Open source, capped, paused in one call, changed only after 48 hours.",
  },
  faq: {
    eyebrow: "Questions",
    title: "Before you move money.",
    sub: "Native or wrapped, fees, timing, and what if it gets stuck.",
  },
  "usdc-to-stellar": {
    eyebrow: "Into Stellar",
    title: "Bridge USDC to Stellar.",
    sub: "Native USDC over Circle's CCTP. Add a USDC trustline, then send.",
  },
  "usdc-from-stellar": {
    eyebrow: "Out of Stellar",
    title: "Send USDC from Stellar.",
    sub: "One signature in Freighter or LOBSTR. Native USDC arrives.",
  },
  "usdc-to-sui": {
    eyebrow: "Into Sui",
    title: "Bridge USDC to Sui.",
    sub: "Circle's own USDC, to any Sui address or .sui name.",
  },
  "usdc-from-sui": {
    eyebrow: "From Sui",
    title: "Send USDC from Sui.",
    sub: "Native USDC to Stellar, Solana and EVM chains over Circle's CCTP.",
  },
  "usdc-from-solana": {
    eyebrow: "From Solana",
    title: "Move USDC off Solana.",
    sub: "Native USDC from Phantom, Solflare or Backpack to Stellar and EVM chains.",
  },
  "usdc-from-aptos": {
    eyebrow: "From Aptos",
    title: "Move USDC off Aptos.",
    sub: "Native USDC from Petra or Nightly to Stellar, Solana and EVM chains.",
  },
  claim: {
    eyebrow: "Claim",
    title: "Finish a stuck transfer yourself.",
    sub: "Circle's attestation is public. Anyone can submit the mint.",
  },
};

/** Every image path: each page's, and each candidate route's. `seo.test.ts` checks none is missing. */
export function ogImageParams(): Array<{ path: string[] }> {
  return [
    ...Object.keys(OG_PAGES).map((key) => ({ path: [key] })),
    ...candidateSlugs().map((slug) => ({ path: ["bridge", slug] })),
  ];
}
