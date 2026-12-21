import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  ARC_PEERS,
  type DomainForwardConfig,
  EVM_ARC_PEERS,
  EVM_CHAINS,
  EVM_CHAIN_IDS,
} from "@xebra/sdk/core";
import { describe, expect, it } from "vitest";
import robots from "../../app/robots";
import { buildDocs } from "./docs";
import { faqFor } from "./faq";
import { articleLd, breadcrumbLd, faqLd, ogImagePath } from "./json-ld";
import { llmsFullTxt, llmsTxt } from "./llms";
import { absoluteMarkdown, renderMarkdown } from "./markdown";
import { OG_PAGES, ogImageParams } from "./og";
import { type SiteFlags, candidateSlugs, isIndexedRoute, offeredRoutes, parseSlug } from "./routes";

/** Production as built on 2026-10-15: Arc sends everywhere, Stellar names every chain. */
const PRODUCTION: SiteFlags = {
  arcEnabled: true,
  stellarSendsTo: EVM_ARC_PEERS,
  evmRoutes: { arcSendsTo: ARC_PEERS, arcReceivesFrom: [] },
  useWrapper: false,
};

const cfg = (cap: bigint, forward = true): DomainForwardConfig => ({
  forward,
  maxForwardFee: cap,
  accountCreation: false,
  maxForwardFeeNewAccount: 0n,
});

/** The wrapper's live list on 2026-10-15: Solana and Arc. */
const LIVE = new Map<number, DomainForwardConfig>([
  [
    5,
    {
      forward: true,
      maxForwardFee: 2_500_000n,
      accountCreation: true,
      maxForwardFeeNewAccount: 4_500_000n,
    },
  ],
  [26, cfg(1_000_000n)],
]);

describe("which routes get a page", () => {
  it("is exactly the routes the bridge offers today", () => {
    const slugs = offeredRoutes(LIVE, PRODUCTION).map((r) => r.slug);
    expect(slugs.slice(0, 2)).toEqual(["stellar-to-solana", "stellar-to-arc"]);
    expect(slugs).not.toContain("stellar-to-base");
    expect(slugs.filter((s) => s.startsWith("arc-to-"))).toHaveLength(25);
    expect(slugs).toHaveLength(27);
  });

  it("adds a Stellar chain once the wrapper commits it, at the committed cap", () => {
    const withBase = new Map(LIVE).set(EVM_CHAINS.base.cctpDomainId, cfg(2_500_000n));
    const base = offeredRoutes(withBase, PRODUCTION).find((r) => r.slug === "stellar-to-base");
    expect(base?.deliveryCapUnits).toBe(250_000);
    expect(base?.via).toBe("stellar-wrapper");
  });

  it("drops a destination the wrapper has switched off", () => {
    const off = new Map(LIVE).set(26, cfg(1_000_000n, false));
    expect(offeredRoutes(off, PRODUCTION).map((r) => r.slug)).not.toContain("stellar-to-arc");
  });

  it("falls back to Solana and Arc at their recorded caps when the contract cannot be read", () => {
    const routes = offeredRoutes(null, PRODUCTION).filter((r) => r.from === "stellar");
    expect(routes.map((r) => [r.slug, r.deliveryCapUnits, r.deliveryCapNewAccountUnits])).toEqual([
      ["stellar-to-solana", 250_000, 450_000],
      ["stellar-to-arc", 100_000, null],
    ]);
  });

  it("offers nothing around Arc in a build that switches it off", () => {
    const stellarOnly = { ...PRODUCTION, evmRoutes: { arcSendsTo: [], arcReceivesFrom: [] } };
    expect(offeredRoutes(LIVE, stellarOnly).every((r) => r.from === "stellar")).toBe(true);
  });

  it("gives every route, offered or not yet, an image, and parses its own slugs", () => {
    const images = new Set(ogImageParams().map((p) => `/og/${p.path.join("/")}`));
    for (const slug of candidateSlugs()) {
      expect(images.has(`/og/bridge/${slug}`)).toBe(true);
      expect(parseSlug(slug)).not.toBeNull();
    }
    for (const r of offeredRoutes(new Map([...LIVE, [6, cfg(2_500_000n)]]), PRODUCTION)) {
      expect(candidateSlugs()).toContain(r.slug);
    }
    expect(parseSlug("stellar-to-starknet")).toBeNull();
  });
});

/** Every switch on: the most pages any build can have. */
const EVERYTHING: SiteFlags = {
  arcEnabled: true,
  stellarSendsTo: EVM_ARC_PEERS,
  evmRoutes: {
    arcSendsTo: ARC_PEERS,
    arcReceivesFrom: EVM_ARC_PEERS,
    evmMesh: EVM_ARC_PEERS,
    evmToSolana: EVM_ARC_PEERS,
    evmToStellar: EVM_CHAIN_IDS,
    evmToSui: EVM_CHAIN_IDS,
  },
  useWrapper: false,
  stellarToSui: true,
  suiSendsTo: ["stellar", "solana", ...EVM_CHAIN_IDS],
  solanaSendsTo: ["stellar", ...EVM_CHAIN_IDS],
  aptosSendsTo: ["stellar", "solana", ...EVM_CHAIN_IDS],
};

/** Every wrapper domain committed, Sui's as one Circle does not deliver. */
const ALL_COMMITTED = new Map<number, DomainForwardConfig>([
  ...LIVE,
  ...EVM_CHAIN_IDS.filter((id) => id !== "arc").map(
    (id) => [EVM_CHAINS[id].cctpDomainId, cfg(2_500_000n)] as const,
  ),
  [8, cfg(0n, false)],
]);

describe("link-preview images", () => {
  // Every route page names `/og/bridge/<slug>` as its image, indexed or not. Search Console found
  // 44 of them answering 404: the pairs between two EVM chains.
  it("exist for every page any build can write, EVM to EVM included", () => {
    const docs = buildDocs(offeredRoutes(ALL_COMMITTED, EVERYTHING), false);
    expect(docs.some((d) => d.path === "/bridge/ink-to-plume")).toBe(true);
    const images = new Set(ogImageParams().map((p) => `/og/${p.path.join("/")}`));
    expect(docs.map((d) => ogImagePath(d.path)).filter((i) => !images.has(i))).toEqual([]);
    for (const d of docs) {
      if (!d.route) continue;
      expect(parseSlug(d.route.slug), d.path).toEqual({ from: d.route.from, to: d.route.to });
      for (const end of [d.route.from, d.route.to]) {
        expect(existsSync(join(process.cwd(), `public/chains/${end}.png`)), end).toBe(true);
      }
    }
  });

  it("are listed once each", () => {
    const all = ogImageParams().map((p) => p.path.join("/"));
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("the written pages", () => {
  const routes = offeredRoutes(LIVE, PRODUCTION);
  const docs = buildDocs(routes, false);
  const paths = new Set(docs.map((d) => d.path));

  it("are unique, titled, and each has its Markdown copy and image", () => {
    expect(paths.size).toBe(docs.length);
    const images = new Set(ogImageParams().map((p) => `/og/${p.path.join("/")}`));
    for (const d of docs) {
      expect(d.markdown.startsWith("# ")).toBe(true);
      expect(d.markdownPath).toBe(d.path === "/" ? "/index.md" : `${d.path}.md`);
      expect(images.has(ogImagePath(d.path))).toBe(true);
      expect(d.description.length).toBeGreaterThan(50);
      // Search results cut a description off at about 160 characters.
      expect(d.description.length, d.path).toBeLessThanOrEqual(160);
      expect(`${d.title} · Xebra`.length, d.path).toBeLessThanOrEqual(60);
    }
    expect(Object.keys(OG_PAGES)).toEqual(
      expect.arrayContaining([
        "home",
        "how-it-works",
        "fees",
        "routes",
        "security",
        "faq",
        "claim",
      ]),
    );
  });

  it("link only to pages that exist", () => {
    for (const d of docs) {
      for (const [, href] of d.markdown.matchAll(/\]\((\/[^)#?]*)[^)]*\)/g)) {
        expect(paths.has(href as string), `${d.path} links to ${href}`).toBe(true);
      }
    }
  });

  it("say Xebra's flat fee from Arc until the wrapper is switched on, and the wrapper's fee after", () => {
    const direct = docs.find((d) => d.path === "/bridge/arc-to-base");
    expect(direct?.markdown).toContain("0.01 USDC plus 0.01% of the amount");
    expect(direct?.markdown).not.toContain("None: you pay Circle's delivery fee only");
    const wrapped = buildDocs(offeredRoutes(LIVE, { ...PRODUCTION, useWrapper: true }), true).find(
      (d) => d.path === "/bridge/arc-to-base",
    );
    expect(wrapped?.markdown).toContain("0.01% of the amount, at least 0.01 USDC");
  });

  it("describe an EVM chain to Stellar as relayed, with no Circle fee", () => {
    const routes = offeredRoutes(LIVE, {
      ...PRODUCTION,
      evmRoutes: { ...PRODUCTION.evmRoutes, evmToStellar: ["base"] },
    });
    const page = buildDocs(routes, false).find((d) => d.path === "/bridge/base-to-stellar");
    expect(page?.markdown).toContain("Circle does not deliver into Stellar");
    expect(page?.markdown).toContain("From 1.02 USDC");
    expect(page?.markdown).toContain("USDC trustline");
  });

  describe("say how a stuck transfer is finished (#358)", () => {
    const routes = offeredRoutes(new Map(LIVE).set(EVM_CHAINS.base.cctpDomainId, cfg(2_500_000n)), {
      ...PRODUCTION,
      evmRoutes: { ...PRODUCTION.evmRoutes, evmToStellar: ["base"] },
    });
    const page = (slug: string) => {
      const markdown =
        buildDocs(routes, false).find((d) => d.path === `/bridge/${slug}`)?.markdown ?? "";
      // Read the section and the table row on their own: "trustline" is already in the "You receive" row.
      return {
        section: markdown.split("## If it does not arrive\n\n")[1]?.split("\n## ")[0] ?? "",
        stuck: markdown.match(/^\| If it gets stuck \| (.*) \|$/m)?.[1] ?? "",
      };
    };

    it("into Stellar: the receiver adds USDC, /claim finishes it for an XLM fee, Xebra usually first", () => {
      const { section, stuck } = page("base-to-stellar");
      expect(stuck).toContain("adds USDC to their Stellar account");
      expect(section).toContain("USDC trustline");
      expect(section).toContain("open [claim](/claim)");
      expect(section).toContain("any Stellar wallet");
      expect(section).toContain("network fee in XLM");
      expect(section).toContain("Xebra's relayer usually finishes it");
      expect(section).not.toContain("paying Stellar's gas");
    });

    it("out of Stellar: keeps today's text", () => {
      const { section, stuck } = page("stellar-to-base");
      expect(stuck).toBe("Claim it yourself at [claim](/claim)");
      expect(section).toBe(
        "The transfer is not lost. Once Circle has attested the burn, anyone can mint it on Base: open [claim](/claim), paste the transaction hash, and submit the mint from your own wallet, paying Base's gas.\n",
      );
    });
  });

  it("give every EVM chain a page to Stellar and to Sui, within search limits", () => {
    const all = offeredRoutes(LIVE, {
      ...PRODUCTION,
      evmRoutes: { ...PRODUCTION.evmRoutes, evmToStellar: EVM_CHAIN_IDS, evmToSui: EVM_CHAIN_IDS },
    });
    const pages = buildDocs(all, false);
    const images = new Set(ogImageParams().map((p) => `/og/${p.path.join("/")}`));
    for (const id of EVM_CHAIN_IDS) {
      for (const to of ["stellar", "sui"]) {
        const page = pages.find((d) => d.path === `/bridge/${id}-to-${to}`);
        expect(page, `${id}-to-${to}`).toBeDefined();
        expect(images.has(`/og/bridge/${id}-to-${to}`)).toBe(true);
        expect(page?.description.length, page?.path).toBeLessThanOrEqual(160);
        expect(`${page?.title} · Xebra`.length, page?.path).toBeLessThanOrEqual(60);
      }
    }
    const sui = pages.find((d) => d.path === "/bridge/base-to-sui")?.markdown;
    expect(sui).toContain("Circle does not deliver into Sui");
    expect(sui).toContain("any Sui address");
    expect(sui).not.toContain("trustline");
    expect(pages.find((d) => d.path === "/fees")?.markdown).not.toMatch(/Arc → (Sui|Stellar)/);
  });

  it("are all listed in llms.txt, and all in llms-full.txt", () => {
    const index = llmsTxt(docs);
    const full = llmsFullTxt(docs);
    expect(index.startsWith("# Xebra\n\n> ")).toBe(true);
    for (const d of docs) {
      expect(index).toContain(`https://xebra.exchange${d.markdownPath}`);
      expect(full).toContain(d.markdown.split("\n")[0] as string);
    }
    expect(full).not.toMatch(/\]\(\/[a-z]/);
  });
});

describe("structured data", () => {
  const docs = buildDocs(offeredRoutes(LIVE, PRODUCTION), false);

  it("parses and names what each page is", () => {
    const route = docs.find((d) => d.path === "/bridge/stellar-to-solana");
    if (!route) throw new Error("missing route page");
    const crumbs = breadcrumbLd(route);
    expect(crumbs.itemListElement.map((i) => i.position)).toEqual([1, 2, 3]);
    expect(crumbs.itemListElement.at(-1)?.item).toBe(
      "https://xebra.exchange/bridge/stellar-to-solana",
    );

    const article = articleLd(route, "2026-10-15");
    expect(article.image).toBe("https://xebra.exchange/og/bridge/stellar-to-solana");
    expect(JSON.parse(JSON.stringify(article))["@type"]).toBe("TechArticle");
  });

  it("answers each FAQ question in plain text", () => {
    const faq = docs.find((d) => d.path === "/faq")?.faq ?? [];
    const ld = faqLd(faq);
    expect(ld.mainEntity.length).toBeGreaterThanOrEqual(10);
    for (const q of ld.mainEntity) expect(q.acceptedAnswer.text).not.toMatch(/\]\(/);
  });
});

describe("markdown", () => {
  it("gives headings ids and opens links off the site in a new tab", () => {
    const html = renderMarkdown(
      "## What it costs\n\n[CCTP](https://developers.circle.com) and [fees](/fees)",
    );
    expect(html).toContain('<h2 id="what-it-costs">What it costs</h2>');
    expect(html).toContain(
      'href="https://developers.circle.com" target="_blank" rel="noopener noreferrer"',
    );
    expect(html).toContain('<a href="/fees">fees</a>');
  });

  it("makes links absolute in the copies read off the site", () => {
    expect(absoluteMarkdown("see [fees](/fees) and [CCTP](https://x.y)")).toBe(
      "see [fees](https://xebra.exchange/fees) and [CCTP](https://x.y)",
    );
  });
});

describe("robots.txt", () => {
  it("closes everything outside production, so a preview never competes with the site", () => {
    // VERCEL_ENV is not "production" under test.
    expect(robots().rules).toEqual([{ userAgent: "*", disallow: "/" }]);
  });
});

describe("routes from chains other than Stellar and the EVM ones", () => {
  const routes = offeredRoutes(new Map(LIVE).set(8, cfg(0n, false)), {
    ...PRODUCTION,
    stellarToSui: true,
    suiSendsTo: ["stellar", "solana", ...EVM_CHAIN_IDS],
    solanaSendsTo: ["stellar", ...EVM_CHAIN_IDS],
    aptosSendsTo: ["stellar", "solana", ...EVM_CHAIN_IDS],
  });
  const docs = buildDocs(routes, false);
  const page = (slug: string) => docs.find((d) => d.path === `/bridge/${slug}`);

  it("get a page each, with an image and within search limits", () => {
    const images = new Set(ogImageParams().map((p) => `/og/${p.path.join("/")}`));
    for (const r of routes) {
      expect(candidateSlugs()).toContain(r.slug);
      expect(images.has(`/og/bridge/${r.slug}`), r.slug).toBe(true);
      const d = page(r.slug);
      expect(d?.description.length, r.slug).toBeLessThanOrEqual(160);
      expect(`${d?.title} · Xebra`.length, r.slug).toBeLessThanOrEqual(60);
    }
    for (const slug of ["stellar-to-sui", "sui-to-stellar", "solana-to-base", "aptos-to-stellar"]) {
      expect(page(slug), slug).toBeDefined();
    }
    expect(page("sui-to-sui")).toBeUndefined();
  });

  it("name the sender's wallet and who completes the transfer", () => {
    expect(page("sui-to-stellar")?.markdown).toContain("a Sui wallet");
    expect(page("sui-to-stellar")?.markdown).toContain("Circle does not deliver into Stellar");
    expect(page("solana-to-base")?.markdown).toContain("Phantom");
    expect(page("solana-to-base")?.markdown).toContain("Quoted live before you sign");
    expect(page("stellar-to-sui")?.markdown).toContain("pay the Sui gas");
    expect(docs.find((d) => d.path === "/fees")?.markdown).not.toContain("| 0 USDC");
  });

  it("gives the fee for transfers from the chains with no Xebra contract on /fees", () => {
    const fees = docs.find((d) => d.path === "/fees");
    expect(fees?.markdown).toContain("## From Sui, Solana, Aptos and EVM chains");
    expect(fees?.markdown).toContain("0.01 USDC plus 0.01% of the amount");
    expect(fees?.markdown).toContain("Xebra's fee is 0.02 USDC and 99.98 USDC is burned");
    expect(fees?.description).toContain("from other chains, 0.01 USDC plus 0.01%");
    expect(fees?.description.length).toBeLessThanOrEqual(160);
  });

  it("says who delivers into Stellar and Sui in the FAQ's answers about waiting", () => {
    const answer = (q: RegExp) => faqFor(false).find((f) => q.test(f.q))?.a ?? "";
    for (const a of [answer(/How long/), answer(/does not arrive/)]) {
      expect(a).toContain("On most chains Circle");
      expect(a).toMatch(/into Stellar and Sui/i);
      expect(a).toContain("Xebra's relayer");
      expect(a).toContain("/claim");
    }
    expect(answer(/does not arrive/)).toContain("needs USDC added to their wallet");
  });

  it("lists every page in llms.txt, one line per source", () => {
    const index = llmsTxt(docs);
    expect(index).toContain("https://xebra.exchange/bridge/sui-to-stellar.md");
    expect(index.split("\n").filter((l) => l.startsWith("- From Sui to:"))).toHaveLength(1);
    expect(index).toContain("https://xebra.exchange/mcp");
  });
});

describe("which route pages search engines are offered", () => {
  it("offers every route touching a chain that is not EVM, or Arc", () => {
    for (const [from, to] of [
      ["monad", "stellar"],
      ["stellar", "sui"],
      ["solana", "monad"],
      ["arc", "monad"],
      ["monad", "arc"],
      ["aptos", "base"],
    ] as const) {
      expect(isIndexedRoute({ from, to }), `${from} to ${to}`).toBe(true);
    }
  });

  it("offers only the busiest pairs between EVM chains", () => {
    expect(isIndexedRoute({ from: "base", to: "arbitrum" })).toBe(true);
    expect(isIndexedRoute({ from: "ethereum", to: "avalanche" })).toBe(true);
    expect(isIndexedRoute({ from: "base", to: "monad" })).toBe(false);
    expect(isIndexedRoute({ from: "monad", to: "xdc" })).toBe(false);
  });
});
