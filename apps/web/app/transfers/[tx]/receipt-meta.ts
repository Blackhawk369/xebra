import type { Metadata } from "next";
import { CHAIN_NAMES, type Chain } from "../../../components/bridge/chain-glyph";
import { SITE_URL } from "../../../lib/site";
import type { receiptFigures } from "../receipt";

export interface ReceiptMetaInput {
  source: string;
  to: string | null;
  sourceTx: string;
  date?: string;
}

/** The chain's display name. Not `send-ui`'s: that is a client module, which the server cannot call. */
export const chainName = (c: string): string => CHAIN_NAMES[c as Chain] ?? c;

/** Builds per-transfer receipt metadata (title, OG image, and noindex robots). */
export function receiptMetadataFrom(
  transfer: ReceiptMetaInput | null,
  figures?: Pick<ReturnType<typeof receiptFigures>, "sent" | "date"> | null,
): Metadata {
  if (!transfer) {
    return {
      title: "Transfer receipt",
      description: "A Xebra transfer, read from the chains.",
      robots: { index: false, follow: false },
    };
  }

  const from = chainName(transfer.source);
  const to = transfer.to ? chainName(transfer.to) : "Unknown";
  const amountPart = figures?.sent ? `${figures.sent}, ` : "";
  const title = `${amountPart}${from} to ${to}`;
  const description = `Xebra transfer receipt: ${title}${figures?.date ? ` (${figures.date})` : ""}.`;
  const ogImage = `${SITE_URL}/og/transfers/${encodeURIComponent(transfer.sourceTx)}`;

  return {
    title,
    description,
    robots: { index: false, follow: false },
    openGraph: {
      title,
      description,
      images: [{ url: ogImage, width: 1200, height: 630, alt: title }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [ogImage],
    },
  };
}
