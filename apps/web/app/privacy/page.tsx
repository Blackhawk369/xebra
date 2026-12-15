import Link from "next/link";
import { SiteFooter } from "../../components/site/site-footer";
import { ContentHeader } from "../../components/site/site-nav";
import { env } from "../../lib/env";
import { pageMetadata } from "../../lib/site";

export const metadata = pageMetadata({
  title: "Privacy",
  description:
    "What Xebra keeps and where: no account, no cookies, no trackers. What stays in your browser, what reaches our servers, and who else sees it.",
  path: "/privacy",
});

const CONTACT = "support@xebra.exchange";

/*
 * Every statement here is checked against the code. Change the page when any of these change:
 * - browser storage: the `xebra-theme` key (app/layout.tsx), lib/beneficiaries.ts,
 *   lib/stellar-transfer.ts, lib/veil-spending.ts and the `xebra.*` transfer keys in the bridge
 *   forms, app/sui and app/near-intents;
 * - no cookies, analytics or trackers: app/layout.tsx, package.json;
 * - what our servers keep: convex/schema.ts (apiKeys, rateWindows), convex/rateLimit.ts and
 *   convex/crons.ts (counts pruned after two minutes), lib/api/auth.ts (per-IP counts on /v1);
 * - hosting: vercel.json and Convex (convex/).
 */
export default function PrivacyPage() {
  return (
    <>
      <ContentHeader />
      <main id="content" className="mx-auto w-full max-w-2xl px-4 pt-14 sm:px-5 sm:pt-20">
        <p
          role="note"
          className="rounded-2xl bg-bone/[0.06] px-4 py-2.5 text-sm text-bone/80 ring-1 ring-inset ring-bone/10"
        >
          <strong className="font-semibold text-bone">Draft.</strong> Not reviewed by a lawyer yet.
        </p>
        <article className="prose-x mt-8">
          <h1>Privacy</h1>
          <p>
            The short version: there is no Xebra account, no tracking cookies and no ads. What you
            send is public on the blockchain, as every blockchain transfer is.
          </p>
          <p className="text-xs text-bone/40">
            Last updated: 14 December 2026. Applies to xebra.exchange, its API and SDK.
          </p>

          <h2 id="who">1. Who is responsible</h2>
          <p>
            Xebra, an on-chain project with no registered company or home country. Contact:{" "}
            <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
          </p>

          <h2 id="browser">2. What stays in your browser</h2>
          <p>
            These are kept only in your browser&rsquo;s storage, are not copied to our servers, and
            are gone when you clear site data:
          </p>
          <ul>
            <li>Your light or dark theme choice, if you pick one.</li>
            <li>Receivers you save, with the names you give them.</li>
            <li>
              A transfer in flight (its transaction, its networks and the address it goes to), so
              the page can pick it up again after a refresh.
            </li>
            <li>If you use a Veil wallet, the spending account address you last entered.</li>
          </ul>
          <p>Xebra sets no cookies, and we do not use advertising or analytics trackers.</p>

          <h2 id="servers">3. What reaches our servers</h2>
          <ul>
            <li>
              <strong>Requests.</strong> To quote, build and follow a transfer, the page sends the
              networks, the amount and the addresses involved. We use them to answer, do not keep
              them in a database and do not build profiles from them.
            </li>
            <li>
              <strong>Your IP address,</strong> when the page or an app uses our public API: it is
              counted per minute to stop abuse (rate limits), and each count is deleted within a few
              minutes.
            </li>
            <li>
              <strong>Request logs</strong> kept by our hosting provider, Vercel, for running and
              securing the site. Our own error messages in them can include the details of a request
              that failed, such as its addresses. We have not set a retention period of our own;
              Vercel keeps these logs for the period our plan with it sets.
            </li>
            <li>
              <strong>API key holders:</strong> the label and contact you give us, a one-way hash of
              your key, and its first few characters so keys can be told apart. We never store the
              whole key.
            </li>
            <li>
              <strong>Emails</strong> you send us.
            </li>
          </ul>

          <h2 id="public">4. What is public anyway</h2>
          <p>
            A transfer is recorded on public blockchains: the addresses, the amount and the time,
            forever. Xebra&rsquo;s transfers can be recognised on chain by Xebra&rsquo;s contract,
            its fee or a short Xebra tag, and our <Link href="/transfers">Transfers</Link> page
            lists them from that public data. It shows each transaction, which links to the
            chain&rsquo;s explorer, and no names. We cannot remove anything from a blockchain.
          </p>

          <h2 id="others">5. Who else sees data</h2>
          <p>
            To work, the page and our servers talk to other services, each under its own privacy
            policy:
          </p>
          <ul>
            <li>Your wallet app, which signs and sends the transaction.</li>
            <li>Network providers (RPC nodes) that read and send transactions.</li>
            <li>Circle, which signs and delivers CCTP transfers.</li>
            <li>NEAR Intents and other providers, only on routes that use them.</li>
            <li>
              Vercel, which hosts the site and the API, and Convex, the database that holds API keys
              and the per-minute request counts.
            </li>
          </ul>
          <p>We do not sell data. We share it with authorities only when the law requires it.</p>

          <h2 id="rights">6. Your choices and rights</h2>
          <p>
            You can use Xebra without telling us who you are. Clear your browser&rsquo;s site data
            to remove everything kept on your device. Depending on where you live you may have the
            right to ask what we hold about you, to correct it or to delete it: write to{" "}
            <a href={`mailto:${CONTACT}`}>{CONTACT}</a>. Data on a blockchain cannot be deleted by
            anyone.
          </p>

          <h2 id="children">7. Children</h2>
          <p>Xebra is not for anyone under 18.</p>

          <h2 id="changes">8. Changes</h2>
          <p>
            When this page changes, the date at the top changes. See also our{" "}
            <Link href="/terms">Terms of use</Link>.
          </p>
        </article>
      </main>
      <SiteFooter
        wrapperContractId={env.cctpWrapperContractId}
        contractLabel="Stellar contract"
        wide
      />
    </>
  );
}
