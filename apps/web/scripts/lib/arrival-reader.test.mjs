import { afterEach, describe, expect, it, vi } from "vitest";
import { parseRecord } from "../../lib/transfers-record";
import { STELLAR_RELAYERS, stellarRelayedTransfers } from "./chain-readers.mjs";
// Two real testnet calls on 21 Dec 2026, as Horizon and an RPC's getLedgers return them: an
// `arrive` that deposited, and an `arrive_plain`. Only the signing account is swapped for a relayer.
import calls from "./fixtures/arrive-testnet.json";

const answer = (body) => new Response(JSON.stringify(body), { status: 200 });

function chain({ op, ledger, events }) {
  vi.stubGlobal("fetch", async (url, init) => {
    if (String(url).includes(`/accounts/${STELLAR_RELAYERS[0]}/operations`)) {
      return answer({ _embedded: { records: [op] } });
    }
    if (String(url).includes("/operations")) return answer({ _embedded: { records: [] } });
    const tx_processing = [
      {
        result: { transaction_hash: op.transaction_hash },
        tx_apply_processing: { v4: { operations: [{ events }] } },
      },
    ];
    expect(JSON.parse(init.body).params.startLedger).toBe(ledger);
    return answer({
      result: {
        ledgers: [
          { sequence: ledger, ledgerCloseTime: "0", metadataJson: { v2: { tx_processing } } },
        ],
      },
    });
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("stellarRelayedTransfers on the arrival contract", () => {
  it.each([
    ["deposited", { outcome: "deposited", shares: "19898000" }],
    ["fallback", { outcome: "fallback", shares: null }],
  ])("records a %s arrival with its fee, and the record keeps it", async (name, arrival) => {
    chain(calls[name]);
    const { found } = await stellarRelayedTransfers();
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ source: "arc", amount: 2, xebraFee: 0.0102, arrival });

    const record = parseRecord({ updatedAt: "2026-12-21T00:00:00Z", transfers: found });
    expect(record?.transfers[0]?.arrival).toEqual(arrival);
  });

  it("lists the transfer without an outcome, and says so, when there is no arrival event", async () => {
    chain({ ...calls.deposited, events: [] });
    const warn = vi.fn();
    const { found } = await stellarRelayedTransfers({}, { warn });
    expect(found[0]?.arrival).toBeUndefined();
    expect(found[0]?.xebraFee).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
  });
});
