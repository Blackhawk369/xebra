"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CHECK_PENDING, CHECK_STEP } from "../../../components/bridge/progress-words";
import { DonePass, MovingScreen, chainName } from "../../../components/bridge/send-ui";
import { getDelivery } from "../../../lib/circle-status";
import { type Stamp, receiptActions, stampFor } from "../receipt";

type Props = {
  transfer: {
    source: string;
    to: string | null;
    sourceTx: string;
    sourceTxUrl: string;
    deliveryTxUrl: string | null;
  };
  figures: { sent: string | null; fees: string | null; date: string; arrival: string | null };
  /** The CCTP domain to ask Circle with, `"stellar"` for a Stellar burn, `null` when it cannot be asked. */
  domain: number | "stellar" | null;
  /** The claim page link, when it can finish this transfer. */
  finish: string | null;
  shareUrl: string;
};

const POLL_MS = 20_000;

/**
 * The receipt. A delivery the record already has is final. Otherwise Circle is asked how it is
 * getting on, and asked again while it is moving, so the page never calls it arrived on a guess.
 */
export function ReceiptView({ transfer: t, figures, domain, finish, shareUrl }: Props) {
  const recorded = t.deliveryTxUrl !== null;
  const [stamp, setStamp] = useState<Stamp | "checking">(recorded ? "arrived" : "checking");
  // Bumped by Try again: asks Circle afresh.
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` asks again on Try again
  useEffect(() => {
    if (recorded) return;
    if (domain === null) {
      setStamp("unknown");
      return;
    }
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      const view = await getDelivery(t.sourceTx, domain === "stellar" ? undefined : domain);
      if (stop) return;
      const next = stampFor({
        recorded: false,
        state: view.status === "known" ? view.state : null,
      });
      setStamp(next);
      if (next === "moving") timer = setTimeout(ask, POLL_MS);
    };
    void ask();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [recorded, domain, t.sourceTx, attempt]);

  const back = (
    <Link href="/transfers" className="back">
      All transfers
    </Link>
  );
  const details = [
    <a key="src" href={t.sourceTxUrl} target="_blank" rel="noopener noreferrer">
      Source transaction {t.sourceTx.slice(0, 6)}…{t.sourceTx.slice(-4)}
    </a>,
    ...(t.deliveryTxUrl
      ? [
          <a key="mint" href={t.deliveryTxUrl} target="_blank" rel="noopener noreferrer">
            Delivery transaction
          </a>,
        ]
      : []),
  ];
  const strip = [
    ...(figures.fees ? [{ label: "Fees", value: figures.fees }] : []),
    ...(figures.arrival ? [{ label: "Arrival", value: figures.arrival }] : []),
    { label: "Date", value: figures.date },
  ];

  if (stamp === "arrived") {
    return (
      <div className="xs">
        {back}
        <DonePass
          title="Transfer receipt"
          from={t.source}
          to={t.to ?? ""}
          address=""
          got={figures.sent ? { label: "Sent", amount: figures.sent.replace(/ USDC$/, "") } : null}
          date={figures.date}
          strip={strip}
          stamp="Arrived"
          actions={
            <Link href="/#bridge" className="primary">
              Send USDC
            </Link>
          }
          share={{ text: "A USDC transfer made with Xebra.", url: shareUrl }}
          details={details}
        />
      </div>
    );
  }

  const from = chainName(t.source);
  const to = t.to ? chainName(t.to) : null;
  const title =
    stamp === "finish" ? "Needs finishing" : stamp === "moving" ? "On the way" : "Transfer receipt";
  const nowLine =
    stamp === "checking"
      ? "Checking with Circle…"
      : stamp === "moving"
        ? CHECK_PENDING
        : stamp === "finish"
          ? "Circle could not deliver it. Anyone can finish it from their own wallet."
          : stamp === "signed"
            ? "Circle has signed it. If it has not arrived, anyone can finish it."
            : domain === null
              ? "Circle cannot be asked about transfers from this chain here."
              : "We couldn't check delivery just now.";
  const actions = receiptActions(stamp, finish, domain !== null);
  return (
    <div className="xs">
      {back}
      <MovingScreen
        title={title}
        lede={`${figures.sent ? `${figures.sent} ` : ""}from ${from}${to ? ` to ${to}` : ""}, sent ${figures.date}.`}
        steps={["You approve", `Leaves ${from}`, CHECK_STEP, "They get it"]}
        done={stamp === "finish" || stamp === "signed" ? 3 : 2}
        nowLine={nowLine}
        stuck="Your USDC is not lost. Once Circle signs a transfer, anyone can finish it from their own wallet; the claim page checks first and says so if it already arrived."
      >
        {actions.finish && finish && (
          <Link href={finish} className="primary mt-4">
            Finish it yourself
          </Link>
        )}
        {actions.retry && (
          <button
            type="button"
            className="primary mt-4"
            onClick={() => {
              setStamp("checking");
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </button>
        )}
        <details className="more">
          <summary>Details</summary>
          <ul className="num">
            {details.map((d) => (
              <li key={d.key}>{d}</li>
            ))}
          </ul>
        </details>
      </MovingScreen>
    </div>
  );
}
