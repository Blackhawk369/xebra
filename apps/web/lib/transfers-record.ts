/**
 * The public record of Xebra's transfers, read from the chains by a scheduled GitHub workflow
 * (`.github/workflows/transfers-record.yml`) and served as JSON at `/api/transfers-record`. Every row names a transaction anyone can open on an explorer.
 */

/** Where anyone can read the record as JSON. */
export const TRANSFERS_RECORD_PATH = "/api/transfers-record";

/**
 * How a row proves Xebra made it: Xebra's contract recorded it, Xebra's fee was paid in the burn
 * itself or beside it, Xebra's relayer signed the mint, or (`listed`) an early transfer from before
 * any of those existed, checked against Circle's record with its burn and mint linked.
 */
export type Proof = "contract" | "fee-in-burn" | "fee-payment" | "layerzero" | "relayed" | "listed";

export interface RecordedTransfer {
  id: string;
  /** The chain the USDC left: "stellar", "arc", "solana", "sui", or an EVM chain id. */
  source: string;
  /** The destination chain, when the chain says it. */
  to: string | null;
  proof: Proof;
  /** Whether the transaction carries Xebra's tag (memo on Solana, ERC-8021 code on EVM). */
  tagged?: boolean;
  /** The fee-table rule that priced Xebra's fee, when the tag names it. */
  feeRule?: string;
  sourceTx: string;
  sourceTxUrl: string;
  /** The mint on the destination chain, when the record has it. */
  deliveryTx?: string;
  deliveryTxUrl?: string;
  at: string;
  /** The coin sent: USDC, or an issuer-run coin sent over LayerZero (USDT0, PYUSD, USDe). */
  coin: string;
  /** `coin` sent, when the chain says it (EVM fee payments do not). */
  amount: number | null;
  xebraFee: number | null;
  /** Circle's delivery fee, when the record read it. */
  circleFee: number | null;
  /** The wallet that sent it, when the chain says it (a G…/C… account on Stellar, 0x… elsewhere). */
  sender?: string;
  /** What the arrival contract did with it, from its event, for a transfer it completed. */
  arrival?: Arrival;
}

/**
 * `deposited` into the vault; `delivered` as USDC because no deposit was asked for; `fallback` to
 * USDC when one was. `shares` is the vault's own count in its smallest unit, when deposited.
 */
export interface Arrival {
  outcome: "deposited" | "delivered" | "fallback";
  shares: string | null;
}

const ARRIVAL_OUTCOMES: readonly Arrival["outcome"][] = ["deposited", "delivered", "fallback"];

function arrivalOf(v: unknown): Arrival | null {
  const a = v as { outcome?: unknown; shares?: unknown } | null;
  const outcome = ARRIVAL_OUTCOMES.find((o) => o === a?.outcome);
  return outcome ? { outcome, shares: str(a?.shares) } : null;
}

export interface Totals {
  transfers: number;
  /** USDC's alone: another coin's amount is never added to it. */
  usdcSent: number;
  /** USDC's alone, for the same reason. */
  xebraFees: number;
  /** Each coin's own count, amount sent and Xebra's fees, USDC included. */
  byCoin: Record<string, { transfers: number; sent: number; xebraFees: number }>;
  /** Chains a listed transfer left or reached. */
  chains: number;
  /** Distinct from-to pairs among transfers whose destination is known. */
  routes: number;
}

export interface TransfersRecord {
  updatedAt: string;
  /** Sources whose record starts later than their first transfer, with the date it starts (older files). */
  coverage: Record<string, string>;
  /** Per chain, how many transfers Xebra's contracts counted and how many of them are listed. */
  contracts: Record<string, { counted: number; listed: number }>;
  totals: Totals;
  transfers: RecordedTransfer[];
}

export type RecordResult =
  | { ok: true; record: TransfersRecord }
  | { ok: false; reason: "unavailable" | "malformed" };

const PROOFS: readonly Proof[] = [
  "contract",
  "fee-in-burn",
  "fee-payment",
  "layerzero",
  "relayed",
  "listed",
];
/**
 * A coin's ticker as the record writes it (letters and digits, so it can be shown as text). A row
 * with no coin is USDC, as every row was before others existed. One with a coin that is not a
 * ticker is `null`: it is dropped, never read as USDC, which would add its amount to USDC's.
 */
const coinOf = (v: unknown): string | null =>
  v === undefined || v === null
    ? "USDC"
    : typeof v === "string" && /^[A-Za-z0-9]{2,12}$/.test(v)
      ? v
      : null;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

/**
 * Keeps only rows the page can show truthfully: a known proof, a transaction and an https explorer
 * link. Anything else in the file is dropped rather than rendered.
 */
export function parseRecord(raw: unknown): TransfersRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.transfers) || typeof r.updatedAt !== "string") return null;
  const transfers: RecordedTransfer[] = [];
  for (const item of r.transfers) {
    if (!item || typeof item !== "object") continue;
    const t = item as Record<string, unknown>;
    const id = str(t.id);
    const source = str(t.source);
    const sourceTx = str(t.sourceTx);
    const sourceTxUrl = str(t.sourceTxUrl);
    const at = str(t.at);
    const proof = PROOFS.find((p) => p === t.proof);
    const coin = coinOf(t.coin);
    if (!id || !source || !sourceTx || !sourceTxUrl || !at || !proof || !coin) continue;
    if (!sourceTxUrl.startsWith("https://") || Number.isNaN(Date.parse(at))) continue;
    const deliveryTx = str(t.deliveryTx);
    const deliveryTxUrl = str(t.deliveryTxUrl);
    transfers.push({
      id,
      source,
      to: str(t.to),
      proof,
      ...(typeof t.tagged === "boolean" ? { tagged: t.tagged } : {}),
      ...(str(t.feeRule) ? { feeRule: str(t.feeRule) as string } : {}),
      sourceTx,
      sourceTxUrl,
      // A mint link is shown only when it is a real https link.
      ...(deliveryTx && deliveryTxUrl?.startsWith("https://") ? { deliveryTx, deliveryTxUrl } : {}),
      at,
      coin,
      amount: num(t.amount),
      xebraFee: num(t.xebraFee),
      circleFee: num(t.circleFee),
      ...(str(t.sender) ? { sender: str(t.sender) as string } : {}),
      ...(arrivalOf(t.arrival) ? { arrival: arrivalOf(t.arrival) as Arrival } : {}),
    });
  }
  transfers.sort((a, b) => b.at.localeCompare(a.at));
  const round = (n: number) => Math.round(n * 1e6) / 1e6;
  const sum = (f: (t: RecordedTransfer) => number | null, coin = "USDC") =>
    round(transfers.filter((t) => t.coin === coin).reduce((s, t) => s + (f(t) ?? 0), 0));
  const byCoin: Totals["byCoin"] = {};
  for (const t of transfers) {
    byCoin[t.coin] ??= { transfers: 0, sent: 0, xebraFees: 0 };
    const c = byCoin[t.coin] as Totals["byCoin"][string];
    c.transfers += 1;
    c.sent = round(c.sent + (t.amount ?? 0));
    c.xebraFees = round(c.xebraFees + (t.xebraFee ?? 0));
  }
  const coverage: Record<string, string> = {};
  if (r.coverage && typeof r.coverage === "object") {
    for (const [k, v] of Object.entries(r.coverage as Record<string, unknown>)) {
      if (typeof v === "string" && !Number.isNaN(Date.parse(v))) coverage[k] = v;
    }
  }
  const contracts: TransfersRecord["contracts"] = {};
  if (r.contracts && typeof r.contracts === "object") {
    for (const [k, v] of Object.entries(r.contracts as Record<string, unknown>)) {
      const c = v as Record<string, unknown> | null;
      const counted = num(c?.counted);
      if (counted === null) continue;
      // Listed is counted again from the rows shown, not taken from the file.
      const listed = transfers.filter((t) => t.proof === "contract" && t.source === k).length;
      contracts[k] = { counted, listed };
    }
  }
  const chains = new Set(transfers.flatMap((t) => [t.source, t.to]).filter(Boolean));
  const routes = new Set(transfers.filter((t) => t.to).map((t) => `${t.source}>${t.to}`));
  return {
    updatedAt: r.updatedAt,
    coverage,
    contracts,
    totals: {
      transfers: transfers.length,
      usdcSent: sum((t) => t.amount),
      xebraFees: sum((t) => t.xebraFee),
      byCoin,
      chains: chains.size,
      routes: routes.size,
    },
    transfers,
  };
}

/** What the page can show from what was read (`null`: nothing answered); never throws. */
export function recordResultFrom(raw: unknown | null): RecordResult {
  if (raw === null || raw === undefined) return { ok: false, reason: "unavailable" };
  const record = parseRecord(raw);
  return record ? { ok: true, record } : { ok: false, reason: "malformed" };
}
