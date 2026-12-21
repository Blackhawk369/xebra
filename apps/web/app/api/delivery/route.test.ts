import { beforeEach, describe, expect, it, vi } from "vitest";

const irisFetch = vi.fn();

vi.mock("../../../lib/server/iris", () => ({
  irisBaseUrl: () => "https://iris.example",
  irisFetch: (...args: unknown[]) => irisFetch(...args),
  stellarDomainId: () => 27,
}));

import { GET } from "./route";

const TX_OK = "a".repeat(64);
const TX_DOWN = "b".repeat(64);
const TX_TIMEOUT = "c".repeat(64);

beforeEach(() => {
  irisFetch.mockReset();
});

describe("GET /api/delivery", () => {
  it("returns 400 on bad src or malformed tx hash", async () => {
    expect((await GET(new Request("http://localhost/api/delivery?tx=short"))).status).toBe(400);
    expect(
      (await GET(new Request(`http://localhost/api/delivery?src=999&tx=${TX_OK}`))).status,
    ).toBe(400);
  });

  it("returns known waiting on 404 from Iris", async () => {
    irisFetch.mockResolvedValue(new Response("{}", { status: 404 }));
    const res = await GET(new Request(`http://localhost/api/delivery?tx=${TX_OK}`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string };
    expect(body.status).toBe("known");
  });

  it("returns unknown on upstream 5xx or timeout", async () => {
    irisFetch.mockResolvedValue(new Response("down", { status: 503 }));
    const down = (await (
      await GET(new Request(`http://localhost/api/delivery?tx=${TX_DOWN}`))
    ).json()) as { status: string };
    expect(down.status).toBe("unknown");

    irisFetch.mockRejectedValue(new DOMException("timeout", "TimeoutError"));
    const timedOut = (await (
      await GET(new Request(`http://localhost/api/delivery?tx=${TX_TIMEOUT}`))
    ).json()) as { status: string };
    expect(timedOut.status).toBe("unknown");
  });
});
