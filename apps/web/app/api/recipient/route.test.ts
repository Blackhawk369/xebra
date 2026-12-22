import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../lib/env", () => ({
  env: {
    usdcSolanaMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    solanaRpcUrl: "https://solana.example",
  },
}));

import { GET } from "./route";

const OWNER = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GET /api/recipient", () => {
  it("returns 400 on missing or invalid owner", async () => {
    expect((await GET(new Request("http://localhost/api/recipient"))).status).toBe(400);
    expect((await GET(new Request("http://localhost/api/recipient?owner=not-valid"))).status).toBe(
      400,
    );
  });

  it("returns exists when RPC returns a Token Program account", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ result: { value: { owner: TOKEN_PROGRAM } } }), {
            status: 200,
          }),
      ),
    );
    const res = await GET(new Request(`http://localhost/api/recipient?owner=${OWNER}`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string };
    expect(body.status).toBe("exists");
  });

  it("returns unknown when upstream RPC is down or times out", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("err", { status: 503 })),
    );
    const down = (await (
      await GET(new Request(`http://localhost/api/recipient?owner=${OWNER}`))
    ).json()) as { status: string };
    expect(down.status).toBe("unknown");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("timeout", "TimeoutError");
      }),
    );
    const timedOut = (await (
      await GET(new Request(`http://localhost/api/recipient?owner=${OWNER}`))
    ).json()) as { status: string };
    expect(timedOut.status).toBe("unknown");
  });
});
