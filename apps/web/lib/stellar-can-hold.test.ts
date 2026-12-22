import { describe, expect, it, vi } from "vitest";
import {
  type HorizonAccount,
  STELLAR_USDC,
  STELLAR_USDT0,
  askMessage,
  canHold,
  fetchStellarAccount,
  receiveVerdict,
} from "./stellar-can-hold";

const USDC = STELLAR_USDC.mainnet;
const EURC = { code: "EURC", issuer: "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2" };
const XLM = { code: "XLM", issuer: null };

const line = (code: string, issuer: string, extra: Record<string, unknown> = {}) => ({
  asset_type: "credit_alphanum4",
  asset_code: code,
  asset_issuer: issuer,
  balance: "0.0000000",
  limit: "922337203685.4775807",
  is_authorized: true,
  ...extra,
});
const account = (...lines: ReturnType<typeof line>[]): HorizonAccount => ({
  balances: [{ asset_type: "native", balance: "5.0000000" }, ...lines],
});

describe("canHold: failure paths first", () => {
  it("an account that does not exist holds nothing, not even XLM", () => {
    const r = canHold(null, [USDC, XLM]);
    expect(r.exists).toBe(false);
    expect(r.tokens).toEqual({ USDC: "inactive", XLM: "inactive" });
  });

  it("no trustline means it cannot receive that token", () => {
    expect(canHold(account(), [USDC]).tokens.USDC).toBe("no-trustline");
  });

  it("a trustline to a different issuer with the same code does not count", () => {
    const fake = line("USDC", "GDFAKEISSUERNOTCIRCLENOTCIRCLENOTCIRCLENOTCIRCLENOTCIRC");
    expect(canHold(account(fake), [USDC]).tokens.USDC).toBe("no-trustline");
  });

  it("a trustline the issuer has not authorised cannot receive", () => {
    const r = canHold(account(line("USDC", USDC.issuer, { is_authorized: false })), [USDC]);
    expect(r.tokens.USDC).toBe("not-authorised");
  });

  it("a trustline whose limit leaves no room for the amount cannot receive it", () => {
    const full = line("USDC", USDC.issuer, { balance: "95.0000000", limit: "100.0000000" });
    expect(canHold(account(full), [USDC], 10).tokens.USDC).toBe("limit");
    expect(canHold(account(full), [USDC], 5).tokens.USDC).toBe("yes");
  });

  it("checks every token on its own", () => {
    const r = canHold(account(line("USDC", USDC.issuer)), [USDC, EURC, XLM]);
    expect(r.tokens).toEqual({ USDC: "yes", EURC: "no-trustline", XLM: "yes" });
  });

  it("XLM needs no trustline on an existing account", () => {
    expect(canHold(account(), [XLM]).tokens.XLM).toBe("yes");
  });
});

describe("canHold: STELLAR_USDT0", () => {
  const USDT0 = STELLAR_USDT0.mainnet;

  it("treats a lookalike USDT0 from another issuer as no-trustline", () => {
    const fake = line("USDT0", "GDFAKEISSUERNOTUSDT0NOTUSDT0NOTUSDT0NOTUSDT0NOTUSDT0NOTU", {
      asset_type: "credit_alphanum12",
    });
    expect(canHold(account(fake), [USDT0]).tokens.USDT0).toBe("no-trustline");
  });

  it("handles authorised, unauthorised, and limit cases for USDT0", () => {
    const ok = line("USDT0", USDT0.issuer, {
      asset_type: "credit_alphanum12",
      balance: "50.0000000",
      limit: "100.0000000",
      is_authorized: true,
    });
    expect(canHold(account(ok), [USDT0], 50).tokens.USDT0).toBe("yes");
    expect(canHold(account(ok), [USDT0], 51).tokens.USDT0).toBe("limit");

    const unauth = line("USDT0", USDT0.issuer, {
      asset_type: "credit_alphanum12",
      is_authorized: false,
    });
    expect(canHold(account(unauth), [USDT0]).tokens.USDT0).toBe("not-authorised");
  });
});

describe("receiveVerdict", () => {
  it("blocks an inactive account and says so plainly", () => {
    const v = receiveVerdict(canHold(null, [USDC]), "USDC");
    expect(v).toMatchObject({ ok: false, kind: "inactive" });
    expect(v.message).toBe(
      "This Stellar address isn't active yet. Ask them to activate their wallet first.",
    );
  });

  it("blocks a missing trustline and names the token", () => {
    const v = receiveVerdict(canHold(account(line("USDC", USDC.issuer)), [USDC, EURC]), "EURC");
    expect(v).toMatchObject({ ok: false, kind: "no-trustline" });
    expect(v.message).toBe(
      "This Stellar address can't receive EURC yet. Ask them to add EURC in their wallet first.",
    );
  });

  it("blocks an unauthorised trustline and a full one", () => {
    const na = canHold(account(line("USDC", USDC.issuer, { is_authorized: false })), [USDC]);
    expect(receiveVerdict(na, "USDC")).toMatchObject({ ok: false, kind: "not-authorised" });
    const full = canHold(
      account(line("USDC", USDC.issuer, { balance: "100.0000000", limit: "100.0000000" })),
      [USDC],
      1,
    );
    expect(receiveVerdict(full, "USDC")).toMatchObject({ ok: false, kind: "limit" });
  });

  it("passes when the token can be held", () => {
    const v = receiveVerdict(canHold(account(line("USDC", USDC.issuer)), [USDC]), "USDC");
    expect(v).toEqual({ ok: true, kind: "yes", message: "Can receive USDC" });
  });

  it("a token the check never looked at is not a yes", () => {
    const v = receiveVerdict(canHold(account(line("USDC", USDC.issuer)), [USDC]), "EURC");
    expect(v.ok).toBe(false);
  });
});

describe("askMessage", () => {
  it("is a plain request, never a link", () => {
    const m = askMessage("no-trustline", "USDC");
    expect(m).toBe(
      "Hi, please add USDC to your Stellar wallet so I can send you money with Xebra.",
    );
    expect(m).not.toMatch(/https?:|www\.|xebra\.exchange/);
  });

  it("asks an inactive account to activate first", () => {
    expect(askMessage("inactive", "USDC")).toBe(
      "Hi, please activate your Stellar wallet (it needs a little XLM) and add USDC, so I can send you money with Xebra.",
    );
    expect(askMessage("inactive", "XLM")).toBe(
      "Hi, please activate your Stellar wallet (it needs a little XLM), so I can send you money with Xebra.",
    );
  });
});

describe("fetchStellarAccount", () => {
  it("reads a 404 as an account that does not exist", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 404 }));
    await expect(fetchStellarAccount("https://h.example", "GABC", f)).resolves.toBeNull();
    expect(f).toHaveBeenCalledWith("https://h.example/accounts/GABC", expect.anything());
  });

  it("throws on any other failure, so a broken check is never read as a yes or a no", async () => {
    const f = vi.fn(async () => new Response("down", { status: 503 }));
    await expect(fetchStellarAccount("https://h.example/", "GABC", f)).rejects.toThrow(/503/);
  });

  it("returns the balances of an account that exists", async () => {
    const body = account(line("USDC", USDC.issuer));
    const f = vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
    await expect(fetchStellarAccount("https://h.example", "GABC", f)).resolves.toEqual(body);
  });
});
