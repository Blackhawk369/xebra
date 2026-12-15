import Link from "next/link";
import { receiptHref } from "../../app/transfers/receipt";
import type { RecordedTransfer } from "../../lib/transfers-record";
import { CHAIN_NAMES, type Chain, ChainGlyph } from "./chain-glyph";

/**
 * "Recent transfers" under the send card: the latest real transfers made with Xebra, from the same
 * public record as /transfers. There is no per-wallet history to show yet, so this is everyone's,
 * and says so; each row opens that transfer's receipt.
 */
const name = (c: string) => CHAIN_NAMES[c as Chain] ?? c;

const when = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export function RecentTransfers({ rows }: { rows: RecordedTransfer[] }) {
  if (rows.length === 0) return null;
  return (
    <section className="xs-recent" aria-labelledby="recent-h">
      <div className="rh">
        <h2 id="recent-h">Recent transfers on Xebra</h2>
        <Link href="/transfers">All transfers</Link>
      </div>
      <div className="list">
        {rows.map((t) => (
          <Link key={t.id} className="tx" href={receiptHref(t)}>
            <span className="pair" aria-hidden="true">
              <ChainGlyph chain={t.source as Chain} />
              {t.to && <ChainGlyph chain={t.to as Chain} />}
            </span>
            <span className="what">
              <b>
                {t.amount !== null ? `${t.amount.toFixed(2)} USDC` : "USDC"} to{" "}
                {t.to ? name(t.to) : "another network"}
              </b>
              <small>
                From {name(t.source)} · {when(t.at)}
              </small>
            </span>
            {t.deliveryTx ? (
              <span className="status">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
                  <path d="M5 12.5l4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Arrived
              </span>
            ) : (
              <span className="status wait">Sent</span>
            )}
          </Link>
        ))}
      </div>
    </section>
  );
}
