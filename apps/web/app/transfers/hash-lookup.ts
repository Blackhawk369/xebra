import type { RecordResult } from "../../lib/transfers-record";
import { lookupReceipt, receiptHref } from "./receipt";

export type HashLookupOutcome =
  | { kind: "empty" }
  | { kind: "found"; href: string }
  | { kind: "missing"; query: string; claimHref: string }
  | { kind: "unreadable"; query: string; claimHref: string };

/** Resolves a transaction hash query from `/transfers?tx=...` against the public record. */
export function resolveHashLookup(
  result: RecordResult,
  rawQuery: string | undefined,
): HashLookupOutcome {
  const query = rawQuery?.trim() ?? "";
  if (!query) return { kind: "empty" };
  const claimHref = `/claim?tx=${encodeURIComponent(query)}`;
  const found = lookupReceipt(result, query);
  if (found.kind === "found") {
    return { kind: "found", href: receiptHref(found.transfer) };
  }
  if (found.kind === "unreadable") {
    return { kind: "unreadable", query, claimHref };
  }
  return { kind: "missing", query, claimHref };
}
