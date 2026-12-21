import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SiteFooter } from "../../../components/site/site-footer";
import { ContentHeader } from "../../../components/site/site-nav";
import { env } from "../../../lib/env";
import { readRecordJson } from "../../../lib/server/transfers-store";
import { SITE_URL } from "../../../lib/site";
import { recordResultFrom } from "../../../lib/transfers-record";
import { finishHref } from "../finish-link";
import { lookupReceipt, receiptFigures, receiptHref, sourceDomainOf } from "../receipt";
import { sourcesOff } from "../sources-off";
import { receiptMetadataFrom } from "./receipt-meta";
import { ReceiptView } from "./receipt-view";

/**
 * One transfer's receipt: the boarding pass from the send screen, filled from the public record.
 * Anyone with the link can open it (the record is public), but it is kept out of search results.
 */

export const revalidate = 1800;

/** None at build time; each receipt is rendered on first request and kept (without this, every
 * visit runs the function). */
export function generateStaticParams() {
  return [];
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ tx: string }>;
}): Promise<Metadata> {
  const { tx } = await params;
  const result = recordResultFrom(await readRecordJson().catch(() => null));
  const found = lookupReceipt(result, tx);
  if (found.kind !== "found") return receiptMetadataFrom(null);
  return receiptMetadataFrom(found.transfer, receiptFigures(found.transfer));
}

export default async function Page({ params }: { params: Promise<{ tx: string }> }) {
  const { tx } = await params;
  const result = recordResultFrom(await readRecordJson().catch(() => null));
  const found = lookupReceipt(result, tx);
  // A record that could not be read says nothing about this transfer. Thrown, not a 404: the
  // error is not cached, the next request asks again, and ./error.tsx offers Try again.
  if (found.kind === "unreadable") throw new Error("transfers record unreadable");
  if (found.kind === "missing") notFound();
  const t = found.transfer;

  const figures = receiptFigures(t);
  const domain = sourceDomainOf(t.source);
  return (
    <>
      <ContentHeader current="/transfers" />
      <main id="content" className="mx-auto w-full max-w-xl px-3 pb-10 pt-[18px]">
        <ReceiptView
          transfer={{
            source: t.source,
            to: t.to,
            sourceTx: t.sourceTx,
            sourceTxUrl: t.sourceTxUrl,
            deliveryTxUrl: t.deliveryTxUrl ?? null,
          }}
          figures={figures}
          // `undefined` is Stellar (no src); `null` is a source Circle cannot be asked about.
          domain={domain === undefined ? "stellar" : domain}
          finish={finishHref(t, sourcesOff())}
          shareUrl={`${SITE_URL}${receiptHref(t)}`}
        />
      </main>
      <SiteFooter wrapperContractId={env.cctpWrapperContractId} />
    </>
  );
}
