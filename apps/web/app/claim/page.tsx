import { Suspense } from "react";
import { docMetadata } from "../../components/content/doc-page";
import { SiteFooter } from "../../components/site/site-footer";
import { env } from "../../lib/env";
import { JsonLd, breadcrumbLd } from "../../lib/seo/json-ld";
import { getDoc } from "../../lib/seo/live";
import { ClaimClient } from "./claim-client";
import { CLAIM_MESSAGES } from "./messages";

/**
 * `/claim`, finishing a transfer whose delivery failed. The form is a client component (it reads the
 * hash from the query string); the page around it is server-rendered, so the explanation is in the
 * HTML for search engines and assistants, and for anyone whose script has not loaded yet.
 */
export function generateMetadata() {
  return docMetadata("/claim");
}

export default async function ClaimPage() {
  const doc = await getDoc("/claim");
  return (
    <>
      <Suspense fallback={<ClaimIntro />}>
        <ClaimClient />
      </Suspense>
      <section
        aria-labelledby="claim-how"
        className="mx-auto w-full max-w-lg px-5 pb-4 text-[0.8125rem] leading-relaxed text-bone/45"
      >
        <h2 id="claim-how" className="text-sm font-semibold text-bone/80">
          {CLAIM_MESSAGES.howItWorks.heading}
        </h2>
        <ol className="mt-3 list-decimal space-y-1.5 pl-5 marker:text-bone/30">
          {CLAIM_MESSAGES.howItWorks.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <p className="mt-3">{CLAIM_MESSAGES.howItWorks.solanaNote}</p>
      </section>
      <SiteFooter
        wrapperContractId={env.cctpWrapperContractId}
        contractLabel={CLAIM_MESSAGES.footer.contractLabel}
      />
      {doc && <JsonLd data={breadcrumbLd(doc)} />}
    </>
  );
}

/** What the server sends before the form's script runs: the same heading and introduction. */
function ClaimIntro() {
  return (
    <main
      id="content"
      className="mx-auto flex w-full max-w-lg flex-col gap-6 px-4 py-16 sm:px-5 sm:py-24"
    >
      <header className="px-1">
        <h1 className="text-2xl font-semibold tracking-tight text-bone [text-wrap:balance]">
          {CLAIM_MESSAGES.intro.heading}
        </h1>
        <p className="mt-3 text-[0.8125rem] leading-relaxed text-bone/50">
          {CLAIM_MESSAGES.intro.body}
        </p>
      </header>
    </main>
  );
}
