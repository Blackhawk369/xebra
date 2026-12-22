/**
 * Where a LayerZero send is, from LayerZero's public scan API. Read only.
 *
 * "Could not check" (`unknown`) is never reported as not delivered: an answer that did not arrive,
 * or does not name this transaction, says nothing about the money.
 */
export type OftDeliveryState = "not_seen" | "on_the_way" | "delivered" | "stuck" | "unknown";

export interface OftDelivery {
  state: OftDeliveryState;
  /** The delivery transaction on the destination, once delivered. */
  deliveryTx: string | null;
}

const SCAN_URL = "https://scan.layerzero-api.com/v1/messages/tx/";

/** Statuses that will not finish by themselves: someone has to retry or unblock the message. */
const STUCK = new Set(["FAILED", "PAYLOAD_STORED", "BLOCKED"]);

interface ScanMessage {
  status?: { name?: string };
  source?: { tx?: { txHash?: string } };
  destination?: { tx?: { txHash?: string } };
}

const sameTx = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export async function readOftDelivery(
  sourceTx: string,
  opts: { fetch?: typeof fetch; timeoutMs?: number } = {},
): Promise<OftDelivery> {
  const answer = (state: OftDeliveryState, deliveryTx: string | null = null) => ({
    state,
    deliveryTx,
  });
  try {
    const res = await (opts.fetch ?? fetch)(`${SCAN_URL}${encodeURIComponent(sourceTx)}`, {
      signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
    });
    if (res.status === 404) return answer("not_seen");
    if (!res.ok) return answer("unknown");
    const body = (await res.json()) as { data?: ScanMessage[] };
    // The API has answered an unknown hash with another transfer: match it ourselves.
    const message = body.data?.find((m) => sameTx(m.source?.tx?.txHash ?? "", sourceTx));
    if (!message) return answer("not_seen");
    const name = message.status?.name ?? "";
    if (name === "DELIVERED") return answer("delivered", message.destination?.tx?.txHash ?? null);
    if (STUCK.has(name)) return answer("stuck");
    return answer(name === "INFLIGHT" || name === "CONFIRMING" ? "on_the_way" : "unknown");
  } catch {
    return answer("unknown");
  }
}
