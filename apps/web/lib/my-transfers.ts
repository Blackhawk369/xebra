import { familyOfChain, readBeneficiaries, remember, writeBeneficiaries } from "./beneficiaries";
import type { RecordedTransfer } from "./transfers-record";

/**
 * A connected wallet's transfers, for "Recent transfers" under the send card.
 *
 * Two sources, merged by transaction (`mergeWithRecord`): Xebra's public record (`/transfers`),
 * which names the sending wallet of each transfer it has read from the chains, and what this
 * browser saw leave, which covers the minutes before the record catches up and routes the record
 * does not read. This device's list lives in `localStorage` and never leaves it. Nothing is shown
 * without a connected wallet.
 */
export interface MyTransfer {
  /** The source transaction. */
  tx: string;
  from: string;
  to: string;
  /** The wallet that sent it. */
  sender: string;
  receiver: string;
  /** What they get, as USDC text, when the form knew it. */
  amount: string | null;
  /** Epoch ms when it was sent. */
  at: number;
  arrived: boolean;
  /** Where to follow it or finish it: a page here, or an https explorer link. */
  href: string;
}

export const MY_TRANSFERS_KEY = "xebra.my-transfers.v1";
export const MY_TRANSFERS_EVENT = "xebra-my-transfers";
export const MAX_MINE = 30;

/** Hex hashes and addresses are case-insensitive; base58 and Stellar ones are not. */
const same = (a: string, b: string) =>
  a.startsWith("0x") && b.startsWith("0x") ? a.toLowerCase() === b.toLowerCase() : a === b;

export function addSent(list: readonly MyTransfer[], t: MyTransfer): MyTransfer[] {
  if (list.some((x) => same(x.tx, t.tx))) return [...list];
  return [t, ...list].sort((a, b) => b.at - a.at).slice(0, MAX_MINE);
}

export function markArrived(list: readonly MyTransfer[], tx: string): MyTransfer[] {
  return list.map((t) => (same(t.tx, tx) ? { ...t, arrived: true } : t));
}

/** The newest `n` sent by any of `senders`. */
export function mineFor(
  list: readonly MyTransfer[],
  senders: readonly string[],
  n: number,
): MyTransfer[] {
  return list.filter((t) => senders.some((s) => same(s, t.sender))).slice(0, n);
}

const text = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

export function parseMine(raw: string | null): MyTransfer[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: MyTransfer[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const tx = text(r.tx);
    const from = text(r.from);
    const to = text(r.to);
    const sender = text(r.sender);
    const receiver = text(r.receiver);
    const href = text(r.href);
    if (!tx || !from || !to || !sender || !receiver || !href) continue;
    if (!(href.startsWith("/") && !href.startsWith("//")) && !href.startsWith("https://")) continue;
    if (typeof r.at !== "number" || !Number.isFinite(r.at)) continue;
    out.push({
      tx,
      from,
      to,
      sender,
      receiver,
      amount: text(r.amount),
      at: r.at,
      arrived: r.arrived === true,
      href,
    });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, MAX_MINE);
}

export function readMine(): MyTransfer[] {
  try {
    return parseMine(window.localStorage.getItem(MY_TRANSFERS_KEY));
  } catch {
    return [];
  }
}

function writeMine(list: readonly MyTransfer[]): void {
  try {
    window.localStorage.setItem(MY_TRANSFERS_KEY, JSON.stringify(list));
    window.dispatchEvent(new Event(MY_TRANSFERS_EVENT));
  } catch {
    // Blocked storage: the transfer itself is unaffected; it just is not listed here.
  }
}

/**
 * A transfer is on chain: list it, and note its receiver as sent to before (so the next send to
 * them is not flagged as a new address). Never throws.
 */
export function noteSent(t: Omit<MyTransfer, "arrived">): void {
  if (typeof window === "undefined") return;
  writeMine(addSent(readMine(), { ...t, arrived: false }));
  const family = familyOfChain(t.to);
  if (family) {
    writeBeneficiaries(remember(readBeneficiaries(), { family, address: t.receiver, now: t.at }));
  }
}

/** The form saw it delivered. */
export function noteArrived(tx: string): void {
  if (typeof window === "undefined") return;
  const list = readMine();
  if (list.some((t) => same(t.tx, tx) && !t.arrived)) writeMine(markArrived(list, tx));
}

const DAY = 86_400_000;
const dayOf = (ms: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/** "Just now", "3 min ago", "3 h ago", "Yesterday", then the date. */
export function sentAgo(at: number, now: number = Date.now()): string {
  const ms = now - at;
  if (ms < 60_000) return "Just now";
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} min ago`;
  const days = Math.round((dayOf(now) - dayOf(at)) / DAY);
  if (days === 0) return `${Math.floor(ms / 3_600_000)} h ago`;
  if (days === 1) return "Yesterday";
  return new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

const units = (n: number) => String(Math.round(n * 1e6) / 1e6);

/**
 * The connected wallets' transfers: the public record's rows they sent (real status, a receipt
 * link), plus the ones this device saw leave that the record has not caught up with yet. One row
 * per transaction; the record wins on status and link, this device keeps the receiver it knows.
 */
export function mergeWithRecord(
  local: readonly MyTransfer[],
  record: readonly RecordedTransfer[],
  senders: readonly string[],
  n: number,
): MyTransfer[] {
  if (senders.length === 0) return [];
  const mine = (s: string | undefined) => !!s && senders.some((x) => same(x, s));
  const out: MyTransfer[] = [];
  for (const r of record) {
    if (!mine(r.sender)) continue;
    const seen = local.find((t) => same(t.tx, r.sourceTx));
    out.push({
      tx: r.sourceTx,
      from: r.source,
      to: r.to ?? seen?.to ?? "",
      sender: r.sender ?? "",
      receiver: seen?.receiver ?? "",
      amount: seen?.amount ?? (r.amount === null ? null : units(r.amount)),
      at: Date.parse(r.at),
      arrived: Boolean(r.deliveryTx) || Boolean(seen?.arrived),
      href: `/transfers/${encodeURIComponent(r.sourceTx)}`,
    });
  }
  for (const t of local) {
    if (mine(t.sender) && !out.some((x) => same(x.tx, t.tx))) out.push(t);
  }
  return out.sort((a, b) => b.at - a.at).slice(0, n);
}
