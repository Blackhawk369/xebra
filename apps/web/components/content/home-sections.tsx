import Link from "next/link";
import type React from "react";
import type { Faq } from "../../lib/seo/faq";
import { stripMarkdown } from "../../lib/seo/json-ld";
import { ENDPOINT_NAMES, type RouteInfo } from "../../lib/seo/routes";

/** The routes people ask for most, in order. Only the ones this build offers are shown. */
const POPULAR = [
  "stellar-to-base",
  "base-to-stellar",
  "stellar-to-solana",
  "solana-to-stellar",
  "ethereum-to-stellar",
  "stellar-to-arbitrum",
  "arbitrum-to-base",
  "stellar-to-sui",
];
const SHOWN = 8;

/** Up to eight real routes: the popular ones first, then any others to fill the row. */
function popularRoutes(routes: RouteInfo[]): RouteInfo[] {
  const bySlug = new Map(routes.map((r) => [r.slug, r]));
  const picked = POPULAR.flatMap((slug) => bySlug.get(slug) ?? []);
  for (const r of routes) {
    if (picked.length >= SHOWN) break;
    if (!picked.includes(r)) picked.push(r);
  }
  return picked.slice(0, SHOWN);
}

/**
 * Below the bridge: how it works, a few routes and the first questions, in text that is in the
 * page's HTML (not drawn after it loads), so search engines and assistants read it too.
 *
 * Kept short on purpose. The plate above is the product; this is reference, each part linking to
 * its full page.
 */
export function HomeSections({ routes, faq }: { routes: RouteInfo[]; faq: Faq[] }) {
  const popular = popularRoutes(routes);
  return (
    <div className="mt-16 space-y-12 pb-10 text-ink">
      <section aria-labelledby="how-heading">
        <SectionHeading id="how-heading" href="/how-it-works" link="How it works">
          Burn, attest, mint
        </SectionHeading>
        <ol className="mt-4 divide-y divide-line overflow-hidden rounded-[1.25rem] border border-line bg-card sm:grid sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          {[
            ["You sign once", "Circle burns your USDC on the chain you send from."],
            ["Circle attests", "Once that chain finalises the burn, Circle signs for it."],
            ["Circle mints", "Native USDC lands at your recipient, usually within minutes."],
          ].map(([title, body], i) => (
            <li key={title} className="px-4 py-4">
              <span className="tabular font-mono text-xs text-ink2">0{i + 1}</span>
              <h3 className="mt-1.5 text-sm font-semibold tracking-[-0.01em]">{title}</h3>
              <p className="mt-1 text-[0.8125rem] leading-relaxed text-ink2">{body}</p>
            </li>
          ))}
        </ol>
      </section>

      {popular.length > 0 && (
        <section aria-labelledby="routes-heading">
          <SectionHeading id="routes-heading" href="/routes" link="All routes">
            Where USDC can go
          </SectionHeading>
          <ul className="mt-2 flex flex-wrap gap-x-4 px-1">
            {popular.map((r) => (
              <li key={r.slug}>
                <Link
                  href={`/bridge/${r.slug}`}
                  className="inline-flex min-h-9 items-center text-sm font-medium underline-offset-4 hover:underline"
                >
                  {ENDPOINT_NAMES[r.from]} to {ENDPOINT_NAMES[r.to]}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="faq-heading">
        <SectionHeading id="faq-heading" href="/faq" link="All questions">
          Before you send
        </SectionHeading>
        <div className="mt-4 divide-y divide-line rounded-[1.25rem] border border-line bg-card">
          {faq.map((f) => (
            <details key={f.q} className="group px-4">
              <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-4 py-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
                <h3>{f.q}</h3>
                <span aria-hidden="true" className="text-lg leading-none text-ink2">
                  <span className="group-open:hidden">+</span>
                  <span className="hidden group-open:inline">&minus;</span>
                </span>
              </summary>
              <p className="pb-4 text-[0.8125rem] leading-relaxed text-ink2">
                {stripMarkdown(f.a)}
              </p>
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}

function SectionHeading({
  id,
  href,
  link,
  children,
}: {
  id: string;
  href: string;
  link: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-1">
      <h2 id={id} className="text-lg font-semibold tracking-[-0.02em]">
        {children}
      </h2>
      <Link
        href={href}
        className="shrink-0 text-[0.8125rem] font-medium text-ink2 underline underline-offset-[3px] transition-colors duration-400 ease-haptic hover:text-ink"
      >
        {link}
      </Link>
    </div>
  );
}
