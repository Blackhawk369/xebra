import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ARC_PEERS,
  type DomainForwardConfig,
  EVM_ARC_PEERS,
  EVM_CHAINS,
  EVM_CHAIN_IDS,
} from "@xebra/sdk/core";
import { describe, expect, it } from "vitest";
import { type Doc, buildDocs } from "./docs";
import { HUBS } from "./hub-list";
import { llmsTxt } from "./llms";
import { OG_PAGES } from "./og";
import { type SiteFlags, offeredRoutes } from "./routes";

const cfg = (cap: bigint, forward = true): DomainForwardConfig => ({
  forward,
  maxForwardFee: cap,
  accountCreation: false,
  maxForwardFeeNewAccount: 0n,
});

/** The wrapper as it was live on 2026-12-10: Solana, Arc, five EVM chains and Sui. */
const COMMITTED = new Map<number, DomainForwardConfig>([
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
  ...(["optimism", "arbitrum", "base", "polygon", "monad"] as const).map(
    (id) => [EVM_CHAINS[id].cctpDomainId, cfg(2_500_000n)] as const,
  ),
  [8, cfg(0n, false)],
]);

const LIVE: SiteFlags = {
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

const routes = offeredRoutes(COMMITTED, LIVE);
const docs = buildDocs(routes, false);

const page = (path: string): Doc => {
  const doc = docs.find((d) => d.path === path);
  if (!doc) throw new Error(`no page at ${path}`);
  return doc;
};

const routeLinks = (doc: Doc) =>
  [...new Set([...doc.markdown.matchAll(/\]\(\/bridge\/([a-z-]+)\)/g)].map((m) => m[1]))].sort();

describe("the hub pages", () => {
  it("are Stellar and Sui, in and out, and Solana and Aptos, out", () => {
    expect(HUBS.map((h) => h.path)).toEqual([
      "/usdc-to-stellar",
      "/usdc-from-stellar",
      "/usdc-to-sui",
      "/usdc-from-sui",
      "/usdc-from-solana",
      "/usdc-from-aptos",
    ]);
  });

  it("link to exactly the routes on offer for that chain and direction", () => {
    for (const hub of HUBS) {
      const expected = routes
        .filter((r) => r[hub.end] === hub.chain)
        .map((r) => r.slug)
        .sort();
      expect(expected.length, hub.path).toBeGreaterThan(1);
      expect(routeLinks(page(hub.path)), hub.path).toEqual(expected);
    }
  });

  it("say how to send to an exchange that needs a memo", () => {
    const markdown = page("/usdc-to-stellar").markdown;
    expect(markdown).toContain("starting with M works as it is");
    expect(markdown).toContain('numeric memo ID, paste the address and type the number under "Add');
    expect(markdown).toContain("A text memo cannot be carried yet");
    expect(markdown).toContain("send a small amount first");
    expect(markdown).not.toContain("no field for a memo");
  });

  it("follow the contract: a destination it has not committed is not offered from Stellar", () => {
    const markdown = page("/usdc-from-stellar").markdown;
    expect(markdown).toContain("/bridge/stellar-to-base");
    expect(markdown).not.toContain("/bridge/stellar-to-ethereum");
    expect(markdown).not.toContain("Ethereum");
  });

  it("are written within search limits, with a breadcrumb, questions and a Markdown copy", () => {
    for (const hub of HUBS) {
      const d = page(hub.path);
      expect(`${d.title} · Xebra`.length, d.title).toBeLessThanOrEqual(60);
      expect(d.description.length, d.path).toBeGreaterThan(50);
      expect(d.description.length, d.description).toBeLessThanOrEqual(160);
      expect(d.markdownPath).toBe(`${hub.path}.md`);
      expect(d.markdown.startsWith("# ")).toBe(true);
      expect(d.breadcrumb.map((c) => c.path)).toEqual(["/", "/routes", hub.path]);
      expect(d.faq?.length, d.path).toBeGreaterThanOrEqual(3);
      for (const f of d.faq ?? []) expect(d.markdown).toContain(`### ${f.q}`);
    }
    const titles = docs.map((d) => d.title);
    for (const hub of HUBS) {
      expect(titles.filter((t) => t === page(hub.path).title)).toHaveLength(1);
    }
    expect(page("/usdc-from-sui").title).not.toBe("Send USDC from Sui"); // `/sui` has that one.
  });

  it("link only to pages that exist", () => {
    const paths = new Set([...docs.map((d) => d.path), "/sui"]);
    for (const hub of HUBS) {
      for (const [, href] of page(hub.path).markdown.matchAll(/\]\((\/[^)#?]*)[^)]*\)/g)) {
        expect(paths.has(href as string), `${hub.path} links to ${href}`).toBe(true);
      }
    }
  });

  it("are linked from the home page, /routes and every route page they cover", () => {
    for (const hub of HUBS) {
      for (const from of ["/", "/routes"]) {
        expect(page(from).markdown, `${from} to ${hub.path}`).toContain(`](${hub.path})`);
      }
    }
    for (const r of routes) {
      const markdown = page(`/bridge/${r.slug}`).markdown;
      for (const hub of HUBS) {
        expect(markdown.includes(`](${hub.path})`), `${r.slug} to ${hub.path}`).toBe(
          r[hub.end] === hub.chain,
        );
      }
    }
  });

  it("are listed in llms.txt", () => {
    const index = llmsTxt(docs);
    for (const hub of HUBS) expect(index).toContain(`https://xebra.exchange${hub.path}.md`);
  });

  it("are not written, or linked, when no route of their kind is on offer", () => {
    const stellarOnly = buildDocs(
      offeredRoutes(new Map([[26, cfg(1_000_000n)]]), {
        arcEnabled: true,
        stellarSendsTo: [],
        evmRoutes: { arcSendsTo: [], arcReceivesFrom: [] },
        useWrapper: false,
      }),
      false,
    );
    const paths = stellarOnly.map((d) => d.path);
    expect(paths).toContain("/usdc-from-stellar");
    for (const path of ["/usdc-to-stellar", "/usdc-to-sui", "/usdc-from-sui"]) {
      expect(paths).not.toContain(path);
      for (const d of stellarOnly) expect(d.markdown, d.path).not.toContain(`](${path}`);
    }
  });

  it("say how a transfer into Stellar is really finished", () => {
    const d = page("/usdc-to-stellar");
    expect(d.markdown).toContain("## Trustline");
    expect(d.markdown).toContain("GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN");
    // The claim page does not submit on Stellar, so the page must not send anyone there to do it.
    expect(d.markdown).toContain("The claim page does not submit mints on Stellar.");
    expect(d.markdown).not.toContain("](/claim)");
    expect(d.markdown).toContain("https://api.xebra.exchange/v1/transfers/");
    // Fast is not offered into Stellar, so Linea's slow finality is the whole story.
    expect(d.markdown).not.toContain("Fast takes seconds");
  });

  // The only per-chain timing in code is how long Circle takes to sign a burn from an EVM chain.
  // Nothing states a finality time for Stellar, Solana, Sui or Aptos, so the pages claim none.
  it("time Circle's signature, not finality", () => {
    for (const path of ["/usdc-to-stellar", "/usdc-to-sui"]) {
      expect(page(path).markdown, path).toContain("| From | Circle signs after |");
      expect(page(path).markdown, path).not.toContain("is final");
    }
    expect(page("/usdc-to-sui").markdown).toContain(
      "| [Stellar](/bridge/stellar-to-sui) | within a few minutes |",
    );
  });

  it("do not repeat 'per transfer' when stating the limit", () => {
    for (const hub of HUBS) {
      expect(page(hub.path).markdown, hub.path).not.toMatch(/Each transfer is [^.]*per transfer/);
    }
  });

  it("state the fee each way", () => {
    expect(page("/usdc-to-stellar").markdown).toContain("on 100 USDC that is 0.02 USDC");
    expect(page("/usdc-from-stellar").markdown).toContain("| 10,000 USDC | 1.00 USDC |");
    expect(page("/usdc-from-stellar").markdown).toContain("0.45");
    expect(page("/usdc-from-sui").markdown).toContain("a little SUI");
  });
});

describe("the Solana and Aptos hub pages", () => {
  const fromRoutes = (chain: string) => routes.filter((r) => r.from === chain);
  const solana = page("/usdc-from-solana");
  const aptos = page("/usdc-from-aptos");

  it("are generated from the live routes: every pair, and nothing the build does not offer", () => {
    for (const [doc, chain] of [
      [solana, "solana"],
      [aptos, "aptos"],
    ] as const) {
      const expected = fromRoutes(chain)
        .map((r) => r.slug)
        .sort();
      expect(expected.length, chain).toBeGreaterThan(20);
      expect(routeLinks(doc), chain).toEqual(expected);
    }
    // Solana reaches Stellar and the EVM chains; Aptos adds Solana. Neither lists itself, Sui or Aptos.
    expect(routeLinks(solana)).toContain("solana-to-stellar");
    expect(routeLinks(solana)).not.toContain("solana-to-aptos");
    expect(routeLinks(aptos)).toContain("aptos-to-solana");
    expect(routeLinks(aptos)).not.toContain("aptos-to-sui");
  });

  it("follow the switches: a chain that is not offered is not linked, and a hub with no route has no page", () => {
    const narrow = buildDocs(
      offeredRoutes(COMMITTED, {
        ...LIVE,
        solanaSendsTo: ["stellar", "base"],
        aptosSendsTo: [],
      }),
      false,
    );
    const solanaPage = narrow.find((d) => d.path === "/usdc-from-solana");
    expect(
      [...(solanaPage?.markdown.matchAll(/\]\(\/bridge\/([a-z-]+)\)/g) ?? [])].map((m) => m[1]),
    ).toEqual(["solana-to-base", "solana-to-stellar"]);
    expect(narrow.some((d) => d.path === "/usdc-from-aptos")).toBe(false);
    for (const d of narrow) expect(d.markdown, d.path).not.toContain("](/usdc-from-aptos)");
  });

  it("name the wallets, the fee rule and what the bridge says about time", () => {
    expect(solana.markdown).toContain("Phantom, Solflare or Backpack");
    expect(solana.markdown).toContain("about 0.0035 SOL");
    expect(solana.markdown).toContain("0.01 USDC plus 0.01% of the amount");
    expect(solana.markdown).toContain("| 100 USDC | 0.02 USDC |");
    expect(solana.markdown).toContain("usually takes a minute or two");
    expect(aptos.markdown).toContain("Petra or Nightly");
    expect(aptos.markdown).toContain("A little APT");
    expect(aptos.markdown).toContain("0.01 USDC plus 0.01% of the amount");
    expect(aptos.markdown).toContain("| 100 USDC | 0.02 USDC |");
    expect(aptos.markdown).toContain("usually takes a few minutes");
  });

  it("say what is different about each chain", () => {
    // Solana: one signature, the fee in the same transaction. Aptos: the burn, then the fee, asked twice.
    expect(solana.markdown).toContain("there is no second prompt");
    expect(solana.markdown).not.toContain("asks for Xebra's fee as a separate transaction");
    expect(aptos.markdown).toContain("asks for Xebra's fee as a separate transaction");
    expect(aptos.faq?.map((f) => f.q)).toContain("Why does my wallet ask twice?");
    expect(aptos.faq?.find((f) => f.q === "Why does my wallet ask twice?")?.a).toContain(
      "Xebra's fee is a second one",
    );
    // Aptos can reach Solana, where Circle may open an account for a higher fee.
    expect(aptos.markdown).toMatch(
      /\| \[Solana\]\(\/bridge\/aptos-to-solana\) \| Circle delivers it \| .* if it opens a Solana account \|/,
    );
    expect(solana.markdown).not.toContain("if it opens a Solana account");
  });

  it("say how a transfer into Stellar is finished, and send no one to claim a Stellar mint", () => {
    for (const doc of [solana, aptos]) {
      expect(doc.markdown, doc.path).toContain("(/usdc-to-stellar#trustline)");
      expect(doc.markdown, doc.path).toContain("Send at least 1.02 USDC");
      expect(doc.markdown, doc.path).toContain(
        "| Stellar | Xebra's relayer completes the mint | Nothing |".replace(
          "| Stellar |",
          `| [Stellar](/bridge/${doc === solana ? "solana" : "aptos"}-to-stellar) |`,
        ),
      );
      expect(doc.markdown, doc.path).toContain("The claim page does not submit mints on Stellar.");
    }
  });

  it("say the recipient of a chain Circle does not deliver to must claim it", () => {
    expect(solana.markdown).toMatch(
      /\[Injective\]\(\/bridge\/solana-to-injective\) \| The recipient claims it \| Nothing/,
    );
    expect(solana.markdown).toMatch(
      /\[Base\]\(\/bridge\/solana-to-base\) \| Circle delivers it \| 0\.50 USDC/,
    );
  });

  it("point a stuck transfer at the claim page for the chains where it works", () => {
    expect(solana.markdown).toContain("choose Solana as the chain you burned on");
    expect(aptos.markdown).toContain("choose Aptos, paste the transaction hash");
  });

  it("claim no finality time and no maximum, which nothing in the code states", () => {
    for (const doc of [solana, aptos]) {
      expect(doc.markdown, doc.path).not.toContain("is final");
      expect(doc.markdown, doc.path).not.toMatch(/at most [\d,.]+ USDC (per|a) transfer/);
      expect(doc.markdown, doc.path).not.toContain("no maximum");
    }
  });

  it("copy no sentence from the Stellar or Sui hubs, or from each other", () => {
    const sentences = (markdown: string) =>
      markdown
        .split("\n")
        .map((l) => l.replace(/^[-\d.\s]+/, "").trim())
        .filter((l) => l.length >= 45 && !l.startsWith("|") && !l.startsWith("#"));
    const others = (path: string) =>
      HUBS.filter((h) => h.path !== path).map((h) => [h.path, page(h.path).markdown] as const);
    const repeated: string[] = [];
    for (const doc of [solana, aptos]) {
      for (const line of sentences(doc.markdown)) {
        for (const [otherPath, other] of others(doc.path)) {
          if (other.includes(line))
            repeated.push(`${doc.path} repeats a line of ${otherPath}: ${line}`);
        }
      }
    }
    expect(repeated).toEqual([]);
  });

  it("are written within search limits, with a breadcrumb, questions and a Markdown copy", () => {
    for (const doc of [solana, aptos]) {
      expect(`${doc.title} · Xebra`.length, doc.title).toBeLessThanOrEqual(60);
      expect(doc.description.length).toBeGreaterThan(50);
      expect(doc.description.length).toBeLessThanOrEqual(160);
      expect(doc.markdownPath).toBe(`${doc.path}.md`);
      expect(doc.route).toBeUndefined();
      expect(doc.faq?.length).toBeGreaterThanOrEqual(3);
    }
    expect(solana.title).toBe("Bridge USDC from Solana to Ethereum, Base and more");
    expect(aptos.title).toBe("Bridge USDC from Aptos to Ethereum, Base and more");
  });

  it("are linked from the footer's guides, with a page file and an image each", () => {
    const footer = readFileSync(join(process.cwd(), "components/site/site-footer.tsx"), "utf8");
    for (const chain of ["solana", "aptos"]) {
      expect(footer).toContain(`href: "/usdc-from-${chain}"`);
      const pageFile = readFileSync(join(process.cwd(), `app/usdc-from-${chain}/page.tsx`), "utf8");
      expect(pageFile).toContain(`<DocPage path="/usdc-from-${chain}" />`);
      expect(pageFile).toContain(`docMetadata("/usdc-from-${chain}")`);
      expect(Object.keys(OG_PAGES)).toContain(`usdc-from-${chain}`);
    }
  });
});
