import type { DeliveryState } from "@xebra/cctp-client";
import { EVM_CHAINS, isEvmChainId } from "@xebra/sdk/core";
import { formatUsdcDisplay, formatUtcDate } from "../../lib/format-locale";
import type { RecordResult, RecordedTransfer, TransfersRecord } from "../../lib/transfers-record";

/**
 * The rules behind a transfer's receipt page (`/transfers/<source transaction>`), kept pure so they
 * are tested without the page. Everything shown comes from the public record or from Circle; a
 * field neither has is left out, never filled in.
 */

/** A receipt is named by its source transaction: the record keeps one row per transaction. */
export function receiptHref(t: Pick<RecordedTransfer, "sourceTx">): string {
  return `/transfers/${encodeURIComponent(t.sourceTx)}`;
}

const sameTx = (a: string, b: string) =>
  a === b || (/^(0x)?[0-9a-fA-F]+$/.test(a) && a.toLowerCase() === b.toLowerCase());

export function findTransfer(record: TransfersRecord, tx: string): RecordedTransfer | null {
  const wanted = tx.trim();
  if (!wanted) return null;
  return record.transfers.find((t) => sameTx(t.sourceTx, wanted)) ?? null;
}

const usdc = (n: number, digits: number, coin = "USDC") =>
  `${formatUsdcDisplay(n, { minDecimals: digits, maxDecimals: 6 })} ${coin}`;

/**
 * What the arrival contract did, in plain words, from the recorded event and never inferred. Shares
 * are the vault's own, which have 7 decimals as Stellar USDC does.
 */
export function arrivalOutcomeLine(arrival: RecordedTransfer["arrival"]): string | null {
  if (!arrival) return null;
  if (arrival.outcome !== "deposited") return "Arrived as USDC";
  const shares = Number(arrival.shares) / 1e7;
  return shares > 0
    ? `Added to their savings (${formatUsdcDisplay(shares, { minDecimals: 2, maxDecimals: 7 })} shares)`
    : "Added to their savings";
}

/** What the pass prints. `null` means the record does not have it, so the pass leaves it out. */
export function receiptFigures(t: RecordedTransfer): {
  sent: string | null;
  fees: string | null;
  date: string;
  arrival: string | null;
} {
  const known = [t.xebraFee, t.circleFee].filter((f): f is number => f !== null);
  const fees = known.length ? Math.round(known.reduce((a, b) => a + b, 0) * 1e6) / 1e6 : null;
  return {
    sent: t.amount === null ? null : usdc(t.amount, 2, t.coin),
    fees: fees === null ? null : usdc(fees, 2, t.coin),
    date: formatUtcDate(t.at),
    arrival: arrivalOutcomeLine(t.arrival),
  };
}

const OTHER_DOMAINS: Record<string, number | undefined> = {
  stellar: undefined,
  sui: 8,
  solana: 5,
  aptos: 9,
};

/**
 * The CCTP domain `/api/delivery` takes as `src` (Stellar needs none, so `undefined`), or `null` when
 * the source is not one Circle can be asked about.
 */
export function sourceDomainOf(source: string): number | undefined | null {
  if (source in OTHER_DOMAINS) return OTHER_DOMAINS[source];
  if (isEvmChainId(source)) return EVM_CHAINS[source].cctpDomainId;
  return null;
}

/**
 * `signed`: Circle signed it and was not asked to deliver it. Xebra's relayer usually has; the record
 * just does not see that mint, so the page offers finishing without saying it is stuck.
 */
export type Stamp = "arrived" | "moving" | "finish" | "signed" | "unknown";

/**
 * What the receipt can honestly say. `recorded`: the record has the delivery. `state`: Circle's
 * answer, or `null` when it could not be asked.
 */
export function stampFor(
  s: { recorded: true } | { recorded: false; state?: DeliveryState | null },
): Stamp {
  if (s.recorded) return "arrived";
  switch (s.state) {
    case "delivered":
      return "arrived";
    case "waiting":
    case "forwarding":
      return "moving";
    case "failed":
      return "finish";
    case "claimable":
      return "signed";
    default:
      return "unknown";
  }
}

/**
 * What the receipt offers. Finish only when Circle has said the transfer is signed and not
 * delivered (`signed`, or `finish` after a failed forward): a check that failed proves nothing,
 * so it offers Try again instead. A source Circle cannot be asked about has nothing to retry.
 */
export function receiptActions(
  stamp: Stamp | "checking",
  finish: string | null,
  canAsk: boolean,
): { finish: boolean; retry: boolean } {
  return {
    finish: finish !== null && (stamp === "signed" || stamp === "finish"),
    retry: canAsk && stamp === "unknown",
  };
}

/**
 * The receipt page's lookup. `missing` only when the record was read and has no such transfer,
 * which is a 404. A record that timed out, failed or came back malformed is `unreadable`: that
 * says nothing about the transfer, so the page must not answer 404 for it.
 */
export function lookupReceipt(
  result: RecordResult,
  tx: string,
): { kind: "found"; transfer: RecordedTransfer } | { kind: "missing" } | { kind: "unreadable" } {
  if (!result.ok) return { kind: "unreadable" };
  let wanted = tx;
  try {
    wanted = decodeURIComponent(tx);
  } catch {
    // A malformed escape is not a transaction the record could have.
  }
  const transfer = findTransfer(result.record, wanted);
  return transfer ? { kind: "found", transfer } : { kind: "missing" };
}
