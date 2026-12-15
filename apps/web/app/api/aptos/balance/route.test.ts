import { beforeEach, describe, expect, it, vi } from "vitest";

const balance = vi.fn();
vi.mock("../../../../lib/aptos/node", () => ({
  aptosUsdcBalance: (...a: unknown[]) => balance(...a),
}));

const { GET } = await import("./route");

const OWNER = `0x${"ab".repeat(32)}`;
const get = async (query: string) => {
  const res = await GET(new Request(`http://x/api/aptos/balance${query}`));
  return {
    status: res.status,
    cache: res.headers.get("cache-control"),
    body: (await res.json()) as Record<string, unknown>,
  };
};

describe("GET /api/aptos/balance", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv("APTOS_ENABLED", "true");
    balance.mockReset().mockResolvedValue(132_400_000n);
  });

  it("answers the USDC an account holds, in base units, never cached", async () => {
    const r = await get(`?owner=${OWNER}`);
    expect(r).toMatchObject({ status: 200, body: { usdc: "132400000" }, cache: "no-store" });
    expect(balance).toHaveBeenCalledWith(OWNER);
  });

  it("refuses anything that is not an Aptos address, without asking the node", async () => {
    for (const q of ["", "?owner=", "?owner=hello", `?owner=${OWNER}00`, "?owner=0x/../view"]) {
      expect((await get(q)).status).toBe(400);
    }
    expect(balance).not.toHaveBeenCalled();
  });

  it("says plainly when the node cannot be read", async () => {
    balance.mockRejectedValue(new Error("the Aptos node answered 503"));
    const r = await get(`?owner=${OWNER}`);
    expect(r.status).toBe(502);
    expect(r.body.error).toBe("Could not read the balance from Aptos right now.");
  });

  it("is off when Aptos is off", async () => {
    vi.stubEnv("APTOS_ENABLED", "");
    expect((await get(`?owner=${OWNER}`)).status).toBe(404);
  });
});
