import Link from "next/link";
import { SiteFooter } from "../../components/site/site-footer";
import { ContentHeader } from "../../components/site/site-nav";
import { env } from "../../lib/env";
import { pageMetadata } from "../../lib/site";

export const metadata = pageMetadata({
  title: "Terms of use",
  description:
    "The terms for using Xebra's site, API and SDK: what Xebra does, that it never holds your money, fees, risks and what you are responsible for.",
  path: "/terms",
});

const CONTACT = "support@xebra.exchange";

export default function TermsPage() {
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
          <h1>Terms of use</h1>
          <p>
            The short version: Xebra is software that helps you send USDC between networks from your
            own wallet. We never hold your money, and a transfer cannot be undone once you sign it.
          </p>
          <p className="text-xs text-bone/40">
            Last updated: 14 December 2026. Applies to xebra.exchange, its API and SDK.
          </p>

          <h2 id="who">1. Who we are</h2>
          <p>
            Xebra (&ldquo;Xebra&rdquo;, &ldquo;we&rdquo;) is an on-chain project with no registered
            company or home country. Contact: <a href={`mailto:${CONTACT}`}>{CONTACT}</a>. By using
            the site, the API or the SDK you agree to these terms. If you do not agree, do not use
            them.
          </p>

          <h2 id="what">2. What Xebra does</h2>
          <p>
            Xebra builds the transaction; your wallet signs and sends it. The USDC moves over
            Circle&rsquo;s Cross-Chain Transfer Protocol (CCTP): it is burned on the network you
            send from and Circle mints the same amount on the network you send to. Some routes use
            other providers, such as NEAR Intents, and say so before you sign.
          </p>
          <p>
            Xebra is not a bank, an exchange, a broker or a money transmitter, and does not give
            financial, tax or legal advice.
          </p>

          <h2 id="custody">3. Your money stays yours</h2>
          <p>
            Xebra never takes custody of your funds. On Stellar, your wallet is the sender and
            Xebra&rsquo;s contract only takes its fee. Where a transfer passes through one of
            Xebra&rsquo;s contracts, as it can out of Arc, it does so inside the one transaction you
            sign and cannot stay there. We cannot move, freeze or return your money, and we never
            ask for your secret key or recovery phrase. Anyone who does is not us.
          </p>

          <h2 id="fees">4. Fees</h2>
          <p>
            Xebra&rsquo;s fee is shown before you sign. Today it is 0.01% of what you send, with
            0.01 USDC as a minimum or added on, depending on the network you send from; see{" "}
            <Link href="/fees">Fees</Link> for each route. Circle may charge its own fee, and every
            network charges gas, paid from your wallet. We may change our fee; a change never
            applies to a transfer you have already signed.
          </p>

          <h2 id="you">5. What you are responsible for</h2>
          <ul>
            <li>
              The address you send to, and the memo when the receiver needs one (exchanges usually
              do). A transfer to a wrong address, a wrong network or without a needed memo can be
              lost for good.
            </li>
            <li>Your wallet, its keys and its recovery phrase.</li>
            <li>Checking the amount, the fees and the receiver before you sign.</li>
            <li>Following the laws that apply to you, including tax.</li>
          </ul>

          <h2 id="eligibility">6. Who may use Xebra</h2>
          <p>
            You must be at least 18 and allowed to use these services where you live. You may not
            use Xebra if you are on a sanctions list, or in a place under comprehensive sanctions,
            or to move money from crime, fraud or theft. We may block addresses or regions from the
            site to meet the law.
          </p>

          <h2 id="delays">7. Delays and stuck transfers</h2>
          <p>
            Times shown are estimates. A transfer waits for the sending network and for Circle to
            sign it, and either can be slow. If a transfer is signed by Circle but not delivered, it
            can still be finished on the <Link href="/claim">Claim</Link> page. We do our best to
            keep this working, but we cannot promise any network, Circle or a wallet will be
            available.
          </p>

          <h2 id="risks">8. Risks</h2>
          <p>
            Blockchains and smart contracts can fail. Xebra&rsquo;s contracts, Circle&rsquo;s
            contracts, a network or a wallet could have a bug, be attacked, be paused or change.
            USDC is issued by Circle, not by Xebra. Xebra&rsquo;s code is open source so anyone can
            check it, but open source is not a guarantee. Use amounts you can afford to wait for.
          </p>

          <h2 id="liability">9. No warranty, and limits on liability</h2>
          <p>
            Xebra is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo;. To the extent the
            law allows, we make no promises beyond these terms, and we are not liable for indirect
            or lost-profit losses, or for losses caused by networks, Circle, wallets, other
            providers or your own mistakes. Where the law does not allow us to limit liability,
            these limits do not apply.
          </p>

          <h2 id="code">10. Code, API and SDK</h2>
          <p>
            Xebra&rsquo;s source code is published under the Apache 2.0 licence on{" "}
            <a href="https://github.com/xebra-org/xebra">GitHub</a>; that licence covers the code.
            API keys may be limited, rate-limited or revoked if they are misused. The Xebra name and
            logo are not licensed for use as your own brand.
          </p>

          <h2 id="changes">11. Changes and law</h2>
          <p>
            We may update these terms; the date at the top changes when we do, and using Xebra after
            that means you accept the new version. Xebra has no home country, so these terms name no
            country&rsquo;s law or courts. Nothing here takes away rights the law where you live
            gives you.
          </p>

          <h2 id="questions">12. Questions</h2>
          <p>
            Write to <a href={`mailto:${CONTACT}`}>{CONTACT}</a>. For security problems see{" "}
            <Link href="/security">Security</Link>. How we handle data is on the{" "}
            <Link href="/privacy">Privacy</Link> page.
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
