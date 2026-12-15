import { beforeEach, describe, expect, it, vi } from "vitest";

const getBalance = vi.fn();
vi.mock("../../../../lib/sui-stellar/client", () => ({
  suiClient: () => ({ core: { getBalance: (...a: unknown[]) => getBalance(...a) } }),
}));

const { GET } = await import("./route");

const OWNER = `0x${"ab".repeat(32)}`;
const USDC = "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC";
const get = async (query: string) => {
  const res = await GET(new Request(`http://x/api/sui-stellar/balance${query}`));
  return {
    status: res.status,
    cache: res.headers.get("cache-control"),
    body: (await res.json()) as Record<string, unknown>,
  };
};

describe("GET /api/sui-stellar/balance", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv("SUI_STELLAR_ENABLED", "true");
    getBalance.mockReset().mockResolvedValue({ balance: { balance: "58200000" } });
  });

  it("answers the USDC an address holds, coins and address balance alike, never cached", async () => {
    const r = await get(`?owner=${OWNER}`);
    expect(r).toMatchObject({ status: 200, body: { usdc: "58200000" }, cache: "no-store" });
    expect(getBalance).toHaveBeenCalledWith({ owner: OWNER, coinType: USDC });
  });

  it("refuses anything that is not a whole Sui address, without asking the node", async () => {
    for (const q of ["", "?owner=0x1", "?owner=name.sui", `?owner=${OWNER}0`]) {
      expect((await get(q)).status).toBe(400);
    }
    expect(getBalance).not.toHaveBeenCalled();
  });

  it("says plainly when the node cannot be read", async () => {
    getBalance.mockRejectedValue(new Error("unavailable"));
    const r = await get(`?owner=${OWNER}`);
    expect(r.status).toBe(502);
    expect(r.body.error).toBe("Could not read the balance from Sui right now.");
  });

  it("is off when Sui is off", async () => {
    vi.stubEnv("SUI_STELLAR_ENABLED", "");
    expect((await get(`?owner=${OWNER}`)).status).toBe(404);
  });
});
