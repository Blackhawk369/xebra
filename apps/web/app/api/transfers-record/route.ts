import { NextResponse } from "next/server";
import { readRecordJson } from "../../../lib/server/transfers-store";

/**
 * The public record of Xebra's transfers, as JSON: what `/transfers` shows, for anyone who wants to
 * check it or build on it. Every row names a transaction on an explorer.
 */
export const runtime = "nodejs";
export const revalidate = 1800;

export async function GET(): Promise<Response> {
  const record = await readRecordJson();
  if (!record) return NextResponse.json({ error: "the record is unavailable" }, { status: 503 });
  return NextResponse.json(record, {
    headers: { "cache-control": "public, max-age=300, s-maxage=1800" },
  });
}
