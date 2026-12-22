import { describe, expect, it, vi } from "vitest";
import { readRecordJson } from "./transfers-store";

describe("reading the transfers record", () => {
  it("reads the copy on the proof-data branch, cacheable for ten minutes", async () => {
    const fetcher = vi.fn(async (_url: unknown, _init?: unknown) => Response.json({ ok: 1 }));
    expect(await readRecordJson(fetcher as unknown as typeof fetch)).toEqual({ ok: 1 });
    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(String(url)).toContain("raw.githubusercontent.com/xebra-org/xebra/proof-data/");
    // `no-store` here would make /transfers render on every visit.
    expect(init).toEqual({ next: { revalidate: 1800 } });
  });

  it("returns null when the copy is missing or nothing answers", async () => {
    const missing = vi.fn(async () => new Response("no", { status: 404 }));
    expect(await readRecordJson(missing as unknown as typeof fetch)).toBeNull();
    const down = vi.fn(async () => {
      throw new Error("offline");
    });
    expect(await readRecordJson(down as unknown as typeof fetch)).toBeNull();
  });
});
