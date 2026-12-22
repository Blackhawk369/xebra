/**
 * One run of the transfers record: read what is new from the chains and return the whole record.
 * Used by the CLI (`transfers-record.mjs`), which the `transfers record` workflow runs. Read-only on every chain, no keys, no files: the caller keeps the record.
 *
 * Each run reads only what is new since the cursors in `state`. A source that fails or times out
 * keeps its cursor and is read again next time, so nothing is skipped. Stellar RPC keeps about
 * seven days of events, so a run is needed at least daily.
 */
import { EVM_CHAINS, isXebraTagged } from "@xebra/sdk/core";
import {
  ARC_FIRST_BLOCK,
  DOMAINS,
  aptosFeeTransfers,
  arcTransfers,
  contractCounts,
  evmFeeTransfers,
  solanaFeeTransfers,
  stellarRelayedTransfers,
  stellarTransfers,
  suiFeeTransfers,
} from "./chain-readers.mjs";
import { mergeRows, totalsOf } from "./record-merge.mjs";

/**
 * The fee addresses the live site uses (xebra.exchange, 26 Nov 2026). They are public by nature:
 * every fee transaction pays them, and the site ships them in its own scripts. A configured
 * address is read in addition to these, so a changed address never hides fees paid to the old one.
 * EVM also keeps the Arc contract's fee recipient, the site's default before its own variable was set.
 */
export const LIVE_FEE_ADDRESSES = {
  evm: ["0x56E819D6F22B92abBEECfc3154E1E389330e17dd", "0x32e95718A4D9B60F2e4Fb1d371189ac5DD28211A"],
  solana: ["GERu2Lf3cHzxRx9Ue9pJyNE6WnosLrnyUR2zxQTwQhDg"],
  sui: ["0xad3cc362509703798caa24023957f3c381a73dfc6e9e963349d9114d79988508"],
  aptos: ["0x58c5010020298b5bd03c8184c6b92a0020fead9907aeedbc5919830f80b9617f"],
};

/** The addresses to read for one family: the configured one first, then the live site's, no repeats. */
export function feeAddressesFor(family, configured, warn = () => {}) {
  const set = configured?.trim();
  if (!set) {
    warn(`no ${family} fee address configured; reading the live site's address instead.`);
    return LIVE_FEE_ADDRESSES[family];
  }
  const all = [set, ...LIVE_FEE_ADDRESSES[family]];
  return all.filter((a, i) => all.findIndex((b) => b.toLowerCase() === a.toLowerCase()) === i);
}

export const RECORD_ABOUT =
  "Every Xebra transfer found on chain: Stellar and Arc from Xebra's contract events; transfers into Stellar from the mints Xebra's relayer signed; Solana and Sui from Xebra's fee paid in the burn's own transaction; Aptos and other EVM chains from payments into Xebra's fee address (tagged with Xebra's ERC-8021 code on EVM, and joined to the burn they paid for); and early transfers from before those existed, checked against Circle's record. Each row links to its transaction. Kept by Xebra's scheduled job (apps/web/scripts/lib/record-run.mjs).";

/**
 * @param {object} opts
 * @param {{cursors?: object, transfers?: object[], gaps?: object[], contracts?: object}} opts.state
 *   The record as the last run left it (empty on the very first run).
 * @param {object[]} opts.backfill Older transfers the RPCs no longer serve (`data/transfers-backfill.json`).
 * @param {{evm?: string|null, solana?: string|null, sui?: string|null, aptos?: string|null}} opts.fees
 *   The configured fee addresses.
 * @param {number} [opts.deadlineMs] Total time this run may take; a source that cannot finish in what is
 *   left keeps its cursor. Default: no limit beyond each source's own budget.
 * @param {number} [opts.evmBudgetMs] Time each EVM chain may take. Their backlog grows with the time
 *   between runs, so a job that runs seldom needs more than the two minutes other sources get.
 * @param {(message: string) => void} [opts.warn]
 * @param {typeof console.log} [opts.log]
 */
export async function runRecord({
  state,
  backfill,
  fees,
  deadlineMs = Number.POSITIVE_INFINITY,
  evmBudgetMs,
  warn = (m) => console.warn(`WARNING: ${m}`),
  log = console.log,
}) {
  const startedAt = Date.now();
  const FEE = {
    evm: feeAddressesFor("evm", fees.evm, warn),
    solana: feeAddressesFor("solana", fees.solana, warn),
    sui: feeAddressesFor("sui", fees.sui, warn),
    aptos: feeAddressesFor("aptos", fees.aptos, warn),
  };
  const cursors = { ...(state.cursors ?? {}) };
  const known = new Map((state.transfers ?? []).map((t) => [t.id, t]));
  const gaps = [...(state.gaps ?? [])];
  const errors = [];

  /**
   * Runs one source within a time budget, so one slow public node cannot hold up the rest. On failure
   * or timeout the source keeps its old cursor and the next run reads the same stretch again.
   * A cursor that is not a string (the relayer's, one per account) is kept as JSON.
   */
  async function source(name, read, budgetMs = 120_000) {
    const left = deadlineMs - (Date.now() - startedAt);
    const budget = Math.min(budgetMs, left);
    if (budget <= 0) {
      warn(`${name}: not read this run (out of time); it keeps its place.`);
      return;
    }
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`no answer within ${Math.round(budget / 1000)} s`)),
        budget,
      );
    });
    try {
      // A reader that can stop part way is told when, with time left to answer.
      const until = Date.now() + budget * 0.75;
      const { found, cursor, gap, behind } = await Promise.race([
        read(cursors[name], { until }),
        timeout,
      ]);
      if (behind) {
        errors.push({ source: name, at: new Date().toISOString(), message: behind });
        warn(`${name}: ${behind}`);
      }
      for (const t of found) known.set(t.id, t);
      if (gap) {
        gaps.push({ source: name, ...gap });
        warn(`${name}: ledgers ${gap.from} to ${gap.to} are older than the RPC keeps.`);
      }
      if (cursor !== undefined && cursor !== null) {
        cursors[name] = typeof cursor === "object" ? JSON.stringify(cursor) : String(cursor);
      }
      log(`${name}: ${found.length} new`);
    } catch (e) {
      errors.push({ source: name, at: new Date().toISOString(), message: String(e.message ?? e) });
      warn(`${name}: not read this run (${e.message ?? e})`);
    } finally {
      clearTimeout(timer);
    }
  }

  // Arc's first run reads the contract's whole history in 5,000-block steps: give it time.
  await source("arc", (c) => arcTransfers(c ? BigInt(c) : ARC_FIRST_BLOCK), 30 * 60_000);
  await source("stellar", (c) => stellarTransfers(c ? Number(c) : undefined), 10 * 60_000);
  // The first run reads each relayer account's whole history from Horizon.
  await source(
    "stellar-relayed",
    (c) => stellarRelayedTransfers(c ? JSON.parse(c) : {}, { warn }),
    10 * 60_000,
  );
  for (const fee of FEE.solana) {
    await source(`solana:${fee}`, (c) => solanaFeeTransfers(fee, c ?? cursors.solana));
  }
  for (const fee of FEE.sui) {
    await source(`sui:${fee}`, (c) => suiFeeTransfers(fee, c ?? cursors.sui));
  }
  for (const fee of FEE.aptos) await source(`aptos:${fee}`, (c) => aptosFeeTransfers(fee, c));
  // Arc's transfers go through the contract; its fee address only sees a fee when the contract is
  // switched off for the site, so it is read like any other chain. Each chain has its own node, so
  // they are read side by side.
  await Promise.all(
    Object.values(EVM_CHAINS).map((chain) =>
      source(
        `evm:${chain.id}`,
        (c, limit) =>
          evmFeeTransfers(chain, FEE.evm, c ? BigInt(c) : undefined, isXebraTagged, limit),
        evmBudgetMs,
      ),
    ),
  );
  // Cursors from before a family could have several addresses; their new names replace them.
  for (const old of ["solana", "sui"]) {
    if (Object.keys(cursors).some((k) => k.startsWith(`${old}:`))) delete cursors[old];
  }

  // Live rows first: a backfill row never replaces one already read live with the same proof.
  const transfers = mergeRows([...known.values(), ...backfill], DOMAINS);
  const totals = totalsOf(transfers);

  /**
   * Each chain's contract count (Stellar's two contracts added up) beside the contract rows found:
   * the record says how many it is missing rather than look complete when it is not.
   */
  let contracts = state.contracts ?? {};
  try {
    const counts = await contractCounts();
    contracts = {};
    for (const [key, n] of Object.entries(counts)) {
      const chain = key.split(":")[0];
      contracts[chain] ??= { counted: 0, listed: 0 };
      contracts[chain].counted += n;
    }
    for (const [chain, c] of Object.entries(contracts)) {
      c.listed = transfers.filter((t) => t.proof === "contract" && t.source === chain).length;
      if (c.listed < c.counted) {
        warn(
          `${chain}: the contracts counted ${c.counted} transfers; the record lists ${c.listed}.`,
        );
      }
    }
  } catch (e) {
    warn(`the contracts' own counts could not be read (${e.message}).`);
  }

  return {
    about: RECORD_ABOUT,
    updatedAt: new Date().toISOString(),
    totals,
    contracts,
    cursors,
    ...(gaps.length ? { gaps } : {}),
    ...(errors.length ? { lastRunErrors: errors } : {}),
    transfers,
  };
}
