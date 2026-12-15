"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  MY_TRANSFERS_EVENT,
  type MyTransfer,
  mineFor,
  readMine,
  sentAgo,
} from "../../lib/my-transfers";
import { TRANSFERS_RECORD_PATH, recordResultFrom } from "../../lib/transfers-record";
import { CHAIN_NAMES, type Chain, ChainGlyph } from "./chain-glyph";
import { useBeneficiaries } from "./use-beneficiaries";

/**
 * "Recent transfers" under the send card (f.html `#recent`): what the connected wallets sent from
 * this browser, newest first, "On the way" until it arrives. Before a wallet is connected it asks
 * for one; with none sent yet it says where they will show.
 *
 * Arrival is what the form saw, or the public record's delivery for the same transaction (it is
 * read only while something is still on its way). Nothing is shown that this device did not see.
 */
const SHOWN = 4;
const name = (c: string) => CHAIN_NAMES[c as Chain] ?? c;
const short = (a: string) =>
  a.length > 13 ? `${a.slice(0, a.startsWith("0x") ? 6 : 4)}…${a.slice(-4)}` : a;
const sameTx = (a: string, b: string) =>
  a.startsWith("0x") ? a.toLowerCase() === b.toLowerCase() : a === b;

export function MyTransfers({
  senders,
  onConnect,
}: {
  /** The addresses of the wallets connected now. */
  senders: readonly string[];
  onConnect: () => void;
}) {
  const [all, setAll] = useState<MyTransfer[] | null>(null);
  const book = useBeneficiaries();
  useEffect(() => {
    const read = () => setAll(readMine());
    read();
    window.addEventListener(MY_TRANSFERS_EVENT, read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener(MY_TRANSFERS_EVENT, read);
      window.removeEventListener("storage", read);
    };
  }, []);

  const rows = useMemo(() => (all ? mineFor(all, senders, SHOWN) : []), [all, senders]);

  // Still on its way here: does the public record already have its delivery?
  const [delivered, setDelivered] = useState<ReadonlySet<string>>(new Set());
  const waiting = rows.filter((t) => !t.arrived).map((t) => t.tx);
  const waitingKey = waiting.join(",");
  // biome-ignore lint/correctness/useExhaustiveDependencies: `waitingKey` stands for `waiting`
  useEffect(() => {
    if (waiting.length === 0) return;
    let live = true;
    (async () => {
      try {
        const r = await fetch(TRANSFERS_RECORD_PATH);
        if (!r.ok) return;
        const result = recordResultFrom(await r.json());
        if (!live || !result.ok) return;
        const done = new Set<string>();
        for (const tx of waiting) {
          if (result.record.transfers.some((t) => t.deliveryTx && sameTx(t.sourceTx, tx))) {
            done.add(tx);
          }
        }
        setDelivered(done);
      } catch {
        // The record is a second opinion; without it a row simply stays "On the way".
      }
    })();
    return () => {
      live = false;
    };
  }, [waitingKey]);

  // Server render and first paint: nothing read yet, so nothing claimed.
  if (all === null) return null;

  const nameFor = (t: MyTransfer) => {
    const b = book.list.find((x) =>
      t.receiver.startsWith("0x")
        ? x.address.toLowerCase() === t.receiver.toLowerCase()
        : x.address === t.receiver,
    );
    return b?.name || short(t.receiver);
  };

  return (
    <section className="xs-recent" aria-labelledby="recent-h">
      <div className="rh">
        <h2 id="recent-h">Recent transfers</h2>
      </div>
      <div className="list">
        {senders.length === 0 ? (
          <div className="blank">
            <p>Connect your wallet to see your transfers.</p>
            <button type="button" className="sm" onClick={onConnect}>
              Connect wallet
            </button>
          </div>
        ) : rows.length === 0 ? (
          <div className="blank">
            <p>No transfers yet. What you send shows up here.</p>
          </div>
        ) : (
          rows.map((t) =>
            t.href.startsWith("https://") ? (
              <a key={t.tx} className="tx" href={t.href} target="_blank" rel="noopener noreferrer">
                <Row t={t} done={t.arrived || delivered.has(t.tx)} to={nameFor(t)} />
              </a>
            ) : (
              <Link key={t.tx} className="tx" href={t.href}>
                <Row t={t} done={t.arrived || delivered.has(t.tx)} to={nameFor(t)} />
              </Link>
            ),
          )
        )}
      </div>
    </section>
  );
}

/** One row: the pair of chains, what went to whom, and whether it has arrived. */
function Row({ t, done, to }: { t: MyTransfer; done: boolean; to: string }) {
  return (
    <>
      <span className="pair" aria-hidden="true">
        <ChainGlyph chain={t.from as Chain} />
        <ChainGlyph chain={t.to as Chain} />
      </span>
      <span className="what">
        <b className="num">
          <span>{t.amount ? `${t.amount} USDC` : "USDC"}</span> <span>to {to}</span>
        </b>
        <small>
          <span>
            {name(t.from)} to {name(t.to)}
          </span>{" "}
          <span>· {sentAgo(t.at)}</span>
        </small>
      </span>
      {done ? (
        <span className="status">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
            <path d="M5 12.5l4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Arrived
        </span>
      ) : (
        <span className="status wait">
          <span className="dot" aria-hidden="true" />
          On the way
        </span>
      )}
    </>
  );
}
