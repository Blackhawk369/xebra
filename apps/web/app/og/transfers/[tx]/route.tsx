import { ImageResponse } from "next/og";
import { readRecordJson } from "../../../../lib/server/transfers-store";
import { recordResultFrom } from "../../../../lib/transfers-record";
import { chainName } from "../../../transfers/[tx]/receipt-meta";
import { lookupReceipt, receiptFigures } from "../../../transfers/receipt";

export const runtime = "nodejs";

/**
 * Per-transfer receipt OG image: reads only the public record and shows amount, chains, date
 * and status. The record holds no receiver.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ tx: string }> }) {
  const { tx } = await params;
  const result = recordResultFrom(await readRecordJson().catch(() => null));
  const found = lookupReceipt(result, tx);

  if (found.kind !== "found") {
    return new ImageResponse(
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: 64,
          background: "#0d0f14",
          color: "#f5f7fa",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ fontSize: 28, opacity: 0.7 }}>Xebra</div>
        <div style={{ fontSize: 52, fontWeight: 700, marginTop: 16 }}>Transfer receipt</div>
      </div>,
      { width: 1200, height: 630 },
    );
  }

  const t = found.transfer;
  const figures = receiptFigures(t);
  const from = chainName(t.source);
  const to = t.to ? chainName(t.to) : "Not recorded";
  const amount = figures.sent ?? "USDC";
  const status = t.deliveryTxUrl ? "Delivered" : "Recorded";

  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 64,
        background: "#0d0f14",
        color: "#f5f7fa",
        fontFamily: "sans-serif",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ fontSize: 28, fontWeight: 600 }}>Xebra · Transfer receipt</div>
        <div
          style={{
            fontSize: 24,
            padding: "8px 20px",
            borderRadius: 999,
            background: "#1c2433",
            color: "#7dd3fc",
          }}
        >
          {status}
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <div style={{ fontSize: 72, fontWeight: 700 }}>{amount}</div>
        <div style={{ fontSize: 40, opacity: 0.9 }}>
          {from} → {to}
        </div>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 24, opacity: 0.7 }}>
        <div>{figures.date}</div>
      </div>
    </div>,
    { width: 1200, height: 630 },
  );
}
