import { afterEach, describe, expect, it, vi } from "vitest";
import { OneClickError, quote, status, tokens } from "./oneclick";

afterEach(() => {
  vi.unstubAllGlobals();
});

const SAMPLE_QUOTE_REQ = {
  dry: true,
  swapType: "EXACT_INPUT" as const,
  slippageTolerance: 100,
  originAsset: "nep141:base-usdc",
  depositType: "ORIGIN_CHAIN" as const,
  destinationAsset: "nep141:near",
  amount: "10000000",
  refundTo: "0x1",
  refundType: "ORIGIN_CHAIN" as const,
  recipient: "alice.near",
  recipientType: "DESTINATION_CHAIN" as const,
  deadline: "2026-12-17T00:00:00Z",
};

describe("1Click client", () => {
  it("returns parsed JSON on 200 for tokens, quote, and status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/v0/tokens")) {
          return new Response(JSON.stringify([{ assetId: "nep141:near", symbol: "NEAR" }]), {
            status: 200,
          });
        }
        if (url.endsWith("/v0/quote")) {
          return new Response(JSON.stringify({ quote: { amountOut: "500" } }), { status: 200 });
        }
        return new Response(JSON.stringify({ status: "SUCCESS" }), { status: 200 });
      }),
    );

    const list = await tokens();
    expect(list).toHaveLength(1);
    const q = await quote(SAMPLE_QUOTE_REQ);
    expect(q.quote.amountOut).toBe("500");
    const s = await status("0xdep");
    expect(s.status).toBe("SUCCESS");
  });

  it("throws OneClickError with the server message on 4xx JSON body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response(JSON.stringify({ message: "Amount too small" }), { status: 400 }),
      ),
    );
    await expect(quote(SAMPLE_QUOTE_REQ)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof OneClickError && err.status === 400 && err.message === "Amount too small",
    );
  });

  it("throws OneClickError with friendly guidance on 5xx", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ message: "Internal server error" }), { status: 500 }),
      ),
    );
    await expect(quote(SAMPLE_QUOTE_REQ)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof OneClickError &&
        err.status === 500 &&
        err.message.includes("NEAR Intents could not quote this"),
    );
  });

  it("throws OneClickError with fallback message on malformed non-JSON error body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>bad gateway</html>", { status: 422 })),
    );
    await expect(quote(SAMPLE_QUOTE_REQ)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof OneClickError && err.status === 422 && err.message === "1Click answered 422",
    );
  });

  it("propagates timeout rejections", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      }),
    );
    await expect(quote(SAMPLE_QUOTE_REQ)).rejects.toThrow(/timeout/i);
  });
});
