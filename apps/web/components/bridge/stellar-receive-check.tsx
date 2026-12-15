"use client";

import { useEffect, useRef, useState } from "react";
import { env } from "../../lib/env";
import {
  STELLAR_USDC,
  type Verdict,
  askMessage,
  canHold,
  fetchStellarAccount,
  receiveVerdict,
} from "../../lib/stellar-can-hold";
import { readStellarRecipient } from "../../lib/stellar-recipient";

export type ReceiveCheck =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "done"; verdict: Verdict }
  /** Horizon could not be asked. Not a verdict: the server checks again before it builds the send. */
  | { state: "unknown" };

const USDC = env.network === "mainnet" ? STELLAR_USDC.mainnet : STELLAR_USDC.testnet;

/**
 * Whether the Stellar address typed into a form can hold USDC, asked as soon as it is a whole
 * address and before anything is signed. A definite no blocks the send (`blocks`); a check that
 * could not run does not, because every route's server reads the trustline again before it builds
 * the transaction.
 */
export function useStellarReceiveCheck(raw: string, enabled: boolean, amount?: number) {
  const [check, setCheck] = useState<ReceiveCheck>({ state: "idle" });
  const recipient = enabled ? readStellarRecipient(raw) : null;
  const account = recipient?.account ?? null;
  // The amount only matters against a trustline limit; whole units keep the re-checks rare.
  const units = amount !== undefined && Number.isFinite(amount) ? Math.ceil(amount) : undefined;

  useEffect(() => {
    if (!account) {
      setCheck({ state: "idle" });
      return;
    }
    setCheck({ state: "checking" });
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      fetchStellarAccount(env.horizonUrl, account, fetch, ctl.signal)
        .then((a) => {
          if (ctl.signal.aborted) return;
          setCheck({ state: "done", verdict: receiveVerdict(canHold(a, [USDC], units), "USDC") });
        })
        .catch(() => {
          if (!ctl.signal.aborted) setCheck({ state: "unknown" });
        });
    }, 250);
    return () => {
      ctl.abort();
      clearTimeout(timer);
    };
  }, [account, units]);

  const blocks = check.state === "checking" || (check.state === "done" && !check.verdict.ok);
  return { check, blocks };
}

/** The line under the address: Checking, a tick and what it can receive, or why not and what to do. */
export function StellarReceiveLine({ check, id }: { check: ReceiveCheck; id?: string }) {
  const [copied, setCopied] = useState<"" | "yes" | "no">("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <div aria-live="polite" id={id} className="empty:hidden">
      {check.state === "checking" && <p className="hint">Checking address…</p>}
      {check.state === "unknown" && (
        <p className="hint">
          We could not check this address just now. It is checked again before anything is sent.
        </p>
      )}
      {check.state === "done" && check.verdict.ok && (
        <p className="ok-line">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M5 12.5l4.5 4.5L19 7.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {check.verdict.message}
        </p>
      )}
      {check.state === "done" && !check.verdict.ok && (
        <>
          <p className="err">{check.verdict.message}</p>
          {(check.verdict.kind === "no-trustline" || check.verdict.kind === "inactive") && (
            <button
              type="button"
              className="sm mt-2"
              onClick={async () => {
                let ok = true;
                try {
                  await navigator.clipboard.writeText(askMessage(check.verdict.kind, "USDC"));
                } catch {
                  ok = false;
                }
                setCopied(ok ? "yes" : "no");
                clearTimeout(timer.current);
                timer.current = setTimeout(() => setCopied(""), 2000);
              }}
            >
              {copied === "yes"
                ? "Copied"
                : copied === "no"
                  ? "Could not copy"
                  : "Copy a message for them"}
            </button>
          )}
        </>
      )}
    </div>
  );
}
