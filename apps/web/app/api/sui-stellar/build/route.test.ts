import { InsufficientUsdcError } from "@xebra/sdk/build";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What POST /api/sui-stellar/build refuses, and one good build checked field by field. The route
 * builds an unsigned Sui burn into Stellar, so each refusal here is a transfer that must not reach a
 * wallet. The Sui node, the Stellar account lookup and the transaction builder are faked; the
 * address checks, the fee table and the recipient wording are the real ones.
 */
const buildBurn = vi.fn();
vi.mock("@xebra/sdk/build", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@xebra/sdk/build")>()),
  buildBurn: (...a: unknown[]) => buildBurn(...a),
}));

vi.mock("../../../../lib/sui-stellar/client", () => ({ suiClient: () => ({ node: "fake" }) }));

const recipientStatus = vi.fn();
vi.mock("../../../../lib/sui-stellar/stellar-side", () => ({
  recipientStatus: (...a: unknown[]) => recipientStatus(...a),
}));

const { POST } = await import("./route");
const { STELLAR_RECIPIENT_FORMAT } = await import("../../../../lib/stellar-recipient");

const SENDER = `0x${"ab".repeat(32)}`;
const FEE_ADDRESS = `0x${"fa".repeat(32)}`;
const G = "GBHC3U6RUUU5NRX7SHZ2XC5HA5JIG364LOMVJLYWM72JFBANWSWYJ7ZV";
/** An exchange deposit address: the account above, with deposit id 1234. */
const M = "MBHC3U6RUUU5NRX7SHZ2XC5HA5JIG364LOMVJLYWM72JFBANWSWYIAAAAAAAAAAE2IXU4";
const CONTRACT = "CA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ";

const READY = { exists: true, hasTrustline: true, balance: 0n };
const GOOD = { sender: SENDER, amount: "5", recipient: G };

const post = async (body: unknown) => {
  const res = await POST(
    new Request("http://x/api/sui-stellar/build", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("SUI_STELLAR_ENABLED", "true");
  vi.stubEnv("SUI_STELLAR_MAX_USDC", "");
  vi.stubEnv("SUI_STELLAR_RELAYER_SECRET", "");
  vi.stubEnv("NEXT_PUBLIC_XEBRA_FEE_ADDRESS_SUI", FEE_ADDRESS);
  buildBurn.mockReset().mockResolvedValue({ transaction: "UNSIGNED_TX" });
  recipientStatus.mockReset().mockResolvedValue(READY);
});

describe("POST /api/sui-stellar/build: the route is off", () => {
  it("answers 404 with the switch-off body while the Sui page is off", async () => {
    vi.stubEnv("SUI_STELLAR_ENABLED", "false");
    const r = await post(GOOD);
    expect(r.status).toBe(404);
    expect(r.body).toEqual({
      error: "This route is switched off on this deployment.",
      code: "feature_disabled",
    });
    expect(buildBurn).not.toHaveBeenCalled();
  });

  it.each(["", "TRUE", "1", "yes"])(
    "stays off when the switch is %j, not exactly true",
    async (v) => {
      vi.stubEnv("SUI_STELLAR_ENABLED", v);
      expect((await post(GOOD)).status).toBe(404);
    },
  );
});

describe("POST /api/sui-stellar/build: refusals before anything is built", () => {
  it.each([
    ["a body that is not JSON", "not json"],
    ["an empty body", ""],
  ])("refuses %s with 400", async (_name, body) => {
    const r = await post(body);
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("Send JSON with sender, amount and recipient.");
  });

  it.each([
    ["no sender", { sender: undefined }],
    ["a sender that is not text", { sender: 7 }],
    ["a Stellar address as the sender", { sender: G }],
    ["a Sui address one character short", { sender: SENDER.slice(0, -1) }],
    ["a Sui address with a non-hex character", { sender: `0x${"zz".repeat(32)}` }],
    ["a Sui address with no 0x", { sender: "ab".repeat(32) }],
  ])("refuses %s as a bad sender", async (_name, change) => {
    const r = await post({ ...GOOD, ...change });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("That is not a Sui address.");
    expect(buildBurn).not.toHaveBeenCalled();
    expect(recipientStatus).not.toHaveBeenCalled();
  });

  it.each([
    ["no recipient", { recipient: undefined }],
    ["a recipient that is not text", { recipient: 7 }],
    ["an empty recipient", { recipient: "" }],
    ["a misspelt G address", { recipient: `${G.slice(0, -1)}A` }],
    ["a Solana address", { recipient: "DtG5HoH4WKC6HjmdTm4k7PNreyQmB1UmpFfqHMCeNj9y" }],
    ["an EVM address", { recipient: "0x140d18eaa68c34c3ca761988f83cf8c395526e1d" }],
    ["a Soroban contract (C...), which has no trustline to check", { recipient: CONTRACT }],
  ])("refuses %s as a bad recipient", async (_name, change) => {
    const r = await post({ ...GOOD, ...change });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe(STELLAR_RECIPIENT_FORMAT);
    expect(buildBurn).not.toHaveBeenCalled();
    expect(recipientStatus).not.toHaveBeenCalled();
  });

  it.each([
    ["no amount", { amount: undefined }],
    ["an amount that is not text", { amount: 5 }],
    ["text that is not a number", { amount: "five" }],
    ["a negative amount", { amount: "-1" }],
    ["more than 6 decimals", { amount: "1.0000001" }],
  ])("refuses %s as a bad amount", async (_name, change) => {
    const r = await post({ ...GOOD, ...change });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("Enter an amount of USDC, up to 6 decimals.");
    expect(buildBurn).not.toHaveBeenCalled();
  });

  it("refuses an amount over the per-transfer cap with 422, and lets the cap itself through", async () => {
    vi.stubEnv("SUI_STELLAR_MAX_USDC", "100");
    const over = await post({ ...GOOD, amount: "100.000001" });
    expect(over.status).toBe(422);
    expect(over.body.error).toBe("The limit is 100 USDC per transfer.");
    expect(buildBurn).not.toHaveBeenCalled();

    expect((await post({ ...GOOD, amount: "100" })).status).toBe(200);
  });

  it("refuses every transfer when the cap cannot be read, rather than lifting it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubEnv("SUI_STELLAR_MAX_USDC", "lots");
    const r = await post(GOOD);
    expect(r.status).toBe(422);
    expect(buildBurn).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("refuses with 503 when Xebra's Sui fee address is not set, and builds nothing", async () => {
    vi.stubEnv("NEXT_PUBLIC_XEBRA_FEE_ADDRESS_SUI", "");
    const r = await post(GOOD);
    expect(r.status).toBe(503);
    expect(r.body.error).toBe(
      "Transfers from Sui are off for now: Xebra's fee address there is not set up.",
    );
    expect(buildBurn).not.toHaveBeenCalled();
  });

  it("refuses an amount the fee would swallow, and asks for more than the fee", async () => {
    const r = await post({ ...GOOD, amount: "0.01" });
    expect(r.status).toBe(422);
    expect(String(r.body.error)).toMatch(/^Send more than Xebra's .* USDC fee\.$/);
    expect(buildBurn).not.toHaveBeenCalled();
  });
});

describe("POST /api/sui-stellar/build: the Stellar account cannot receive", () => {
  it("refuses with 422 when the account does not exist yet", async () => {
    recipientStatus.mockResolvedValue({ exists: false, hasTrustline: false, balance: 0n });
    const r = await post(GOOD);
    expect(r.status).toBe(422);
    expect(r.body.error).toBe(
      "That Stellar account does not exist yet. It needs XLM to be created and a USDC trustline before it can receive.",
    );
    expect(buildBurn).not.toHaveBeenCalled();
  });

  it("refuses with 422 when the account has no USDC trustline", async () => {
    recipientStatus.mockResolvedValue({ exists: true, hasTrustline: false, balance: 0n });
    const r = await post(GOOD);
    expect(r.status).toBe(422);
    expect(r.body.error).toBe(
      "That Stellar account has no USDC trustline. Add one, then try again.",
    );
    expect(buildBurn).not.toHaveBeenCalled();
  });

  it("names the G account behind an exchange deposit address that cannot receive", async () => {
    recipientStatus.mockResolvedValue({ exists: true, hasTrustline: false, balance: 0n });
    const r = await post({ ...GOOD, recipient: M });
    expect(r.status).toBe(422);
    expect(r.body.error).toBe(
      `That deposit address belongs to the Stellar account ${G}, which has no USDC trustline. Check with the exchange that it takes USDC on Stellar.`,
    );
    expect(buildBurn).not.toHaveBeenCalled();
  });
});

describe("POST /api/sui-stellar/build: the Sui side refuses or fails", () => {
  it("refuses with 422 and both amounts when the wallet holds less USDC than it needs", async () => {
    buildBurn.mockRejectedValue(new InsufficientUsdcError(1_500_000n, 5_000_000n));
    const r = await post(GOOD);
    expect(r.status).toBe(422);
    // The route's wording today: the second amount has no unit after it.
    expect(r.body.error).toBe("That Sui address holds 1.5 USDC, less than 5.");
  });

  it("answers 502 with a plain sentence, and no detail, when the build fails for another reason", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    buildBurn.mockRejectedValue(new Error("grpc: connection reset by peer 10.0.0.7"));
    const r = await post(GOOD);
    expect(r.status).toBe(502);
    expect(r.body).toEqual({ error: "Could not prepare the transfer. Try again in a moment." });
    expect(log).toHaveBeenCalledWith("sui-stellar build failed", expect.any(Error));
    log.mockRestore();
  });

  it("answers 502, not a crash, when the Stellar lookup throws", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    recipientStatus.mockRejectedValue(new Error("horizon timed out"));
    const r = await post(GOOD);
    expect(r.status).toBe(502);
    expect(buildBurn).not.toHaveBeenCalled();
    log.mockRestore();
  });
});

describe("POST /api/sui-stellar/build: a good build", () => {
  it("builds the burn to a G account, field by field", async () => {
    vi.stubEnv("SUI_STELLAR_RELAYER_SECRET", "");
    const r = await post(GOOD);

    expect(r.status).toBe(200);
    // 5 USDC entered. Xebra's flat fee is 0.01 plus 0.01% of it, 10,500 units, taken out of the 5;
    // the burn, and what reaches the recipient, is the rest.
    expect(r.body).toEqual({
      transaction: "UNSIGNED_TX",
      amount: "4.9895",
      xebraFee: "0.0105",
      relayer: false,
    });
    expect(recipientStatus).toHaveBeenCalledWith(G);
    expect(buildBurn).toHaveBeenCalledTimes(1);
    expect(buildBurn).toHaveBeenCalledWith(
      { node: "fake" },
      {
        sender: SENDER,
        amount: 4_989_500n,
        stellarRecipient: G,
        fee: { address: FEE_ADDRESS, amount: 10_500n },
      },
    );
  });

  it("checks the trustline of the G account behind an M address, and burns to the M address whole", async () => {
    const r = await post({ ...GOOD, recipient: M });
    expect(r.status).toBe(200);
    expect(recipientStatus).toHaveBeenCalledWith(G);
    expect(buildBurn).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ stellarRecipient: M }),
    );
  });

  it("trims spaces around the sender and the recipient", async () => {
    const r = await post({ sender: ` ${SENDER}  `, amount: "5", recipient: `  ${G} ` });
    expect(r.status).toBe(200);
    expect(buildBurn).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ sender: SENDER, stellarRecipient: G }),
    );
  });

  it("tells the page a relayer will finish the transfer only when one is set up", async () => {
    // A real secret seed, made for this test and holding nothing.
    vi.stubEnv(
      "SUI_STELLAR_RELAYER_SECRET",
      "SBMHRIJ6YUFAZYVSXWI32VLH4VI3I2DS7KLIH2BMABHXOP5FE6XJHXFI",
    );
    const withRelayer = await post(GOOD);
    expect(withRelayer.body.relayer).toBe(true);

    vi.stubEnv("SUI_STELLAR_RELAYER_SECRET", "not a seed");
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const withTypo = await post(GOOD);
    expect(withTypo.body.relayer).toBe(false);
    log.mockRestore();
  });
});
