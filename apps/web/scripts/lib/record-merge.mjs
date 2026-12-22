/**
 * Turns the rows every reader found into the record's list and totals. Kept apart from the
 * readers (no network, no chain libraries) so it can be tested on its own.
 */

/** How strongly a row's proof ties it to Xebra; when two rows are one transfer, the stronger stays. */
export const STRENGTH = {
  contract: 5,
  "fee-in-burn": 4,
  layerzero: 4,
  relayed: 3,
  "fee-payment": 2,
  listed: 1,
};

/**
 * A transfer from an EVM chain into Stellar is found twice with no transaction in common: the mint
 * Xebra's relayer signed, and the fee paid on the source chain beside the burn. They are one when
 * the chain, the payer and the amount agree and the mint follows the burn within six hours; the
 * relayed row keeps its mint and takes the burn and the fee.
 */
function joinFeesToMints(rows) {
  const account = (s) =>
    String(s ?? "")
      .slice(-40)
      .toLowerCase();
  const out = [...rows];
  const isFee = (t) => t.proof === "fee-payment" && t.domain === 27 && t.feeTx;
  const isOpenMint = (t) => t.proof === "relayed" && t.deliveryTx && !t.feeTx;
  for (const fee of out.filter(isFee).sort((a, b) => a.at.localeCompare(b.at))) {
    let best = -1;
    let bestGap = Number.POSITIVE_INFINITY;
    out.forEach((t, i) => {
      if (!isOpenMint(t) || t.source !== fee.source || t.amount !== fee.amount) return;
      if (account(t.sender) !== account(fee.sender)) return;
      const gap = Date.parse(t.at) - Date.parse(fee.at);
      if (gap >= -60_000 && gap <= 6 * 3_600_000 && Math.abs(gap) < bestGap) {
        best = i;
        bestGap = Math.abs(gap);
      }
    });
    if (best === -1) continue;
    out[best] = {
      ...out[best],
      sourceTx: fee.sourceTx,
      sourceTxUrl: fee.sourceTxUrl,
      feeTx: fee.feeTx,
      xebraFee: fee.xebraFee,
      ...(fee.feeRule ? { feeRule: fee.feeRule } : {}),
      at: fee.at,
    };
    out.splice(out.indexOf(fee), 1);
  }
  return out;
}

/**
 * One row per transfer, newest first. The same transfer can come from two places (a backfill row
 * and a live one, or a relayed mint and a listed burn): rows that share an id, a burn transaction
 * or a mint transaction are one. Each row gets `to`, the destination's name from `domains`, and an
 * ISO `at`.
 */
export function mergeRows(rows, domains) {
  const kept = new Map(); // id -> row
  const byKey = new Map(); // id, burn or mint transaction -> id of the kept row
  const keysOf = (t) =>
    [t.id, t.sourceTx, t.deliveryTx, t.feeTx].filter(Boolean).map((k) => String(k).toLowerCase());
  for (const raw of rows) {
    const t = {
      ...raw,
      coin: raw.coin ?? "USDC",
      at: new Date(raw.at).toISOString(),
      to:
        raw.domain === null || raw.domain === undefined
          ? (raw.to ?? null)
          : (domains[raw.domain] ?? null),
    };
    const twinId = keysOf(t)
      .map((k) => byKey.get(k))
      .find(Boolean);
    const twin = twinId ? kept.get(twinId) : null;
    let winner = t;
    let loser = null;
    if (twin) {
      // The first row read wins a tie, so a backfill row never replaces a live one.
      const stronger = (STRENGTH[t.proof] ?? 0) > (STRENGTH[twin.proof] ?? 0);
      winner = stronger ? t : twin;
      loser = stronger ? twin : t;
      kept.delete(twin.id);
      // The winner takes a mint link only the other had.
      if (!winner.deliveryTx && loser.deliveryTx) {
        winner = { ...winner, deliveryTx: loser.deliveryTx, deliveryTxUrl: loser.deliveryTxUrl };
      }
      // And the fee rule only the other's tag named.
      if (!winner.feeRule && loser.feeRule) winner = { ...winner, feeRule: loser.feeRule };
    }
    kept.set(winner.id, winner);
    for (const k of [...keysOf(winner), ...(loser ? keysOf(loser) : [])]) byKey.set(k, winner.id);
  }
  return joinFeesToMints([...kept.values()]).sort((a, b) => b.at.localeCompare(a.at));
}

const round = (n) => Math.round(n * 1e6) / 1e6;

/**
 * Transfers, USDC sent, Xebra's fees, chains touched and routes used, plus the same per source, per
 * coin, and Xebra's fees per fee rule for the transfers whose tag names one.
 *
 * Coins are never added together: a coin's amounts are only ever totalled with that coin's. The
 * headline `usdcSent` and `xebraFees` are USDC's alone; `byCoin` has every coin's own figures,
 * USDC included.
 */
export function totalsOf(transfers) {
  const bySource = {};
  const byFeeRule = {};
  const byCoin = {};
  for (const t of transfers) {
    const coin = t.coin ?? "USDC";
    byCoin[coin] ??= { transfers: 0, sent: 0, xebraFees: 0 };
    byCoin[coin].transfers += 1;
    byCoin[coin].sent = round(byCoin[coin].sent + (t.amount ?? 0));
    byCoin[coin].xebraFees = round(byCoin[coin].xebraFees + (t.xebraFee ?? 0));

    bySource[t.source] ??= { transfers: 0, usdcSent: 0, xebraFees: 0 };
    bySource[t.source].transfers += 1;
    if (coin === "USDC") {
      bySource[t.source].usdcSent = round(bySource[t.source].usdcSent + (t.amount ?? 0));
      bySource[t.source].xebraFees = round(bySource[t.source].xebraFees + (t.xebraFee ?? 0));
    }
    if (t.feeRule && coin === "USDC") {
      byFeeRule[t.feeRule] ??= { transfers: 0, xebraFees: 0 };
      byFeeRule[t.feeRule].transfers += 1;
      byFeeRule[t.feeRule].xebraFees = round(byFeeRule[t.feeRule].xebraFees + (t.xebraFee ?? 0));
    }
  }
  const chains = new Set(transfers.flatMap((t) => [t.source, t.to]).filter(Boolean));
  const routes = new Set(transfers.filter((t) => t.to).map((t) => `${t.source}>${t.to}`));
  return {
    transfers: transfers.length,
    usdcSent: byCoin.USDC?.sent ?? 0,
    xebraFees: byCoin.USDC?.xebraFees ?? 0,
    chains: chains.size,
    routes: routes.size,
    bySource,
    byFeeRule,
    byCoin,
  };
}
