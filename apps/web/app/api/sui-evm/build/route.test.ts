import { InsufficientUsdcError } from "@xebra/sdk/build";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What POST /api/sui-evm/build refuses, and one good build checked field by field. The route builds
 * an unsigned Sui burn, so each refusal here is a transfer that must not reach a wallet. Circle's
 * health, the Sui node, the Solana account lookup and the transaction builder are faked; the
 * address checks, the fee table and the fee plan are the real ones.
 */
const buildForwardedBurn = vi.fn();
vi.mock("@xebra/sdk/build", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@xebra/sdk/build")>()),
  buildForwardedBurn: (...a: unknown[]) => buildForwardedBurn(...a),
}));

const checkCircle = vi.fn();
vi.mock("@xebra/cctp-client", () => ({ checkCircle: (...a: unknown[]) => checkCircle(...a) }));

vi.mock("../../../../lib/server/iris", () => ({
  irisBaseUrl: () => "https://iris.test",
  irisBudget: () => ({}),
  irisFetch: vi.fn(),
}));
vi.mock("../../../../lib/sui-stellar/client", () => ({ suiClient: () => ({ node: "fake" }) }));

const solanaRecipient = vi.fn();
vi.mock("../../recipient/route", () => ({ GET: (...a: unknown[]) => solanaRecipient(...a) }));

const { POST } = await import("./route");

const SENDER = `0x${"ab".repeat(32)}`;
const FEE_ADDRESS = `0x${"fa".repeat(32)}`;
const EVM = "0x140d18eaa68c34c3ca761988f83cf8c395526e1d";
const SOLANA_WALLET = "DtG5HoH4WKC6HjmdTm4k7PNreyQmB1UmpFfqHMCeNj9y";
const SOLANA_TOKEN_ACCOUNT = "2GiJjxVmqSSTL2yfUbVnBBDkTeXEn1DM8QM2ZrRGumte";

/** Circle's quote for the route: 0.016778 USDC to deliver, no speed fee at Standard. */
const STANDARD = {
  finalityThreshold: 2000,
  low: 10_000,
  med: 12_000,
  high: 16_778,
  minimumFeePpb: 0,
};
const healthy = { status: "ok", reasons: [], tiers: { standard: STANDARD, fast: null } };

/** What a good request sends: 5 USDC to Monad, with the fee the page showed. */
const GOOD = { sender: SENDER, amount: "5", recipient: EVM, chain: "monad", maxFee: "16778" };

const post = async (body: unknown) => {
  const res = await POST(
    new Request("http://x/api/sui-evm/build", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("SUI_STELLAR_ENABLED", "true");
  vi.stubEnv("SUI_SENDS_TO_EVM", "monad");
  vi.stubEnv("SUI_SENDS_TO_SOLANA", "true");
  vi.stubEnv("SUI_STELLAR_MAX_USDC", "");
  vi.stubEnv("NEXT_PUBLIC_XEBRA_FEE_ADDRESS_SUI", FEE_ADDRESS);
  buildForwardedBurn.mockReset().mockResolvedValue({ transaction: "UNSIGNED_TX" });
  checkCircle.mockReset().mockResolvedValue(healthy);
  solanaRecipient
    .mockReset()
    .mockResolvedValue(
      Response.json({ tokenAccount: SOLANA_TOKEN_ACCOUNT, status: "exists", owner: SOLANA_WALLET }),
    );
});

describe("POST /api/sui-evm/build: the route is off", () => {
  it("answers 404 with the switch-off body while the Sui page is off", async () => {
    vi.stubEnv("SUI_STELLAR_ENABLED", "false");
    const r = await post(GOOD);
    expect(r.status).toBe(404);
    expect(r.body).toEqual({
      error: "This route is switched off on this deployment.",
      code: "feature_disabled",
    });
    expect(buildForwardedBurn).not.toHaveBeenCalled();
  });

  it("answers 404 when no EVM chain and no Solana is switched on", async () => {
    vi.stubEnv("SUI_SENDS_TO_EVM", "none");
    vi.stubEnv("SUI_SENDS_TO_SOLANA", "false");
    expect((await post(GOOD)).status).toBe(404);
    expect(checkCircle).not.toHaveBeenCalled();
  });
});

describe("POST /api/sui-evm/build: refusals before Circle is asked", () => {
  it.each([
    ["a body that is not JSON", "not json"],
    ["an empty body", ""],
  ])("refuses %s with 400", async (_name, body) => {
    const r = await post(body);
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("Send JSON with sender, amount, recipient, chain and maxFee.");
  });

  it.each([
    ["a chain Sui does not send to", { chain: "base" }],
    ["a chain left out", { chain: undefined }],
  ])("refuses %s with 400", async (_name, change) => {
    const r = await post({ ...GOOD, ...change });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("Sui does not send to that chain.");
    expect(checkCircle).not.toHaveBeenCalled();
  });

  it("refuses Solana with 400 while Solana is switched off", async () => {
    vi.stubEnv("SUI_SENDS_TO_SOLANA", "false");
    const r = await post({ ...GOOD, chain: "solana", recipient: SOLANA_WALLET });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("Sui does not send to that chain.");
    expect(checkCircle).not.toHaveBeenCalled();
  });

  it.each([
    ["no sender", { sender: undefined }],
    ["a sender that is not text", { sender: 7 }],
    ["an EVM address as the sender", { sender: EVM }],
    ["a Sui address one character short", { sender: `0x${"ab".repeat(32)}`.slice(0, -1) }],
    ["a Sui address with a non-hex character", { sender: `0x${"zz".repeat(32)}` }],
  ])("refuses %s as a bad sender", async (_name, change) => {
    const r = await post({ ...GOOD, ...change });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("That is not a Sui address.");
    expect(buildForwardedBurn).not.toHaveBeenCalled();
  });

  it.each([
    ["no recipient", { recipient: undefined }],
    ["a recipient that is not text", { recipient: 7 }],
    ["an address one character short", { recipient: EVM.slice(0, -1) }],
    ["a Sui address", { recipient: SENDER }],
  ])("refuses %s on an EVM chain", async (_name, change) => {
    const r = await post({ ...GOOD, ...change });
    expect(r.status).toBe(400);
    expect(typeof r.body.error).toBe("string");
    expect(checkCircle).not.toHaveBeenCalled();
    expect(buildForwardedBurn).not.toHaveBeenCalled();
  });

  it("refuses a recipient that is not a Solana address on Solana", async () => {
    const r = await post({ ...GOOD, chain: "solana", recipient: EVM });
    expect(r.status).toBe(400);
    expect(solanaRecipient).not.toHaveBeenCalled();
    expect(buildForwardedBurn).not.toHaveBeenCalled();
  });

  it.each([
    ["no amount", { amount: undefined }],
    ["an amount that is not text", { amount: 5 }],
    ["text that is not a number", { amount: "five" }],
    ["zero", { amount: "0" }],
    ["a negative amount", { amount: "-1" }],
    ["more than 6 decimals", { amount: "1.0000001" }],
  ])("refuses %s as a bad amount", async (_name, change) => {
    const r = await post({ ...GOOD, ...change });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("Enter an amount of USDC, up to 6 decimals.");
    expect(checkCircle).not.toHaveBeenCalled();
  });

  it.each([
    ["no fee", { maxFee: undefined }],
    ["a fee that is a number, not text", { maxFee: 16778 }],
    ["a fee with a decimal point", { maxFee: "0.016778" }],
    ["a negative fee", { maxFee: "-1" }],
    ["a fee with 13 digits", { maxFee: "1000000000000" }],
  ])("refuses %s, since the page must send the fee it showed", async (_name, change) => {
    const r = await post({ ...GOOD, ...change });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("The fee shown was not sent. Reload the page.");
    expect(checkCircle).not.toHaveBeenCalled();
  });

  it("refuses an amount over the per-transfer cap with 422, and lets the cap itself through", async () => {
    vi.stubEnv("SUI_STELLAR_MAX_USDC", "100");
    const over = await post({ ...GOOD, amount: "100.000001" });
    expect(over.status).toBe(422);
    expect(over.body.error).toBe("The limit is 100.00 USDC per transfer.");
    expect(checkCircle).not.toHaveBeenCalled();

    expect((await post({ ...GOOD, amount: "100" })).status).toBe(200);
  });

  it("refuses every transfer when the cap cannot be read, rather than lifting it", async () => {
    vi.stubEnv("SUI_STELLAR_MAX_USDC", "lots");
    const r = await post(GOOD);
    expect(r.status).toBe(422);
    expect(buildForwardedBurn).not.toHaveBeenCalled();
  });

  it("refuses with 503 and the fee address's family when Xebra's Sui fee address is not set", async () => {
    vi.stubEnv("NEXT_PUBLIC_XEBRA_FEE_ADDRESS_SUI", "");
    const r = await post(GOOD);
    expect(r.status).toBe(503);
    expect(r.body.error).toBe(
      "Transfers from Sui are off for now: Xebra's fee address there is not set up.",
    );
    expect(buildForwardedBurn).not.toHaveBeenCalled();
  });
});

describe("POST /api/sui-evm/build: Circle is down or the price moved", () => {
  it("refuses with 503, naming the chain and Circle's reason, when Circle is down", async () => {
    checkCircle.mockResolvedValue({
      status: "down",
      reasons: ["Circle's fee quote did not answer."],
      tiers: { standard: null, fast: null },
    });
    const r = await post(GOOD);
    expect(r.status).toBe(503);
    expect(r.body.error).toBe(
      "Circle cannot deliver to Monad right now: Circle's fee quote did not answer.. Nothing was burned; try again shortly.",
    );
    expect(buildForwardedBurn).not.toHaveBeenCalled();
  });

  it("refuses with 503 when Circle is down, even if a Standard quote is still in the answer", async () => {
    checkCircle.mockResolvedValue({
      status: "down",
      reasons: [],
      tiers: { standard: STANDARD, fast: null },
    });
    const r = await post(GOOD);
    expect(r.status).toBe(503);
    expect(buildForwardedBurn).not.toHaveBeenCalled();
  });

  it("refuses with 503 when Circle answers but quotes no Standard row", async () => {
    checkCircle.mockResolvedValue({
      status: "degraded",
      reasons: [],
      tiers: { standard: null, fast: STANDARD },
    });
    const r = await post(GOOD);
    expect(r.status).toBe(503);
    expect(r.body.error).toBe(
      "Circle cannot deliver to Monad right now. Nothing was burned; try again shortly.",
    );
    expect(buildForwardedBurn).not.toHaveBeenCalled();
  });

  it("refuses with 422 when delivery costs more than the chain's ceiling", async () => {
    checkCircle.mockResolvedValue({
      status: "ok",
      reasons: [],
      tiers: { standard: { ...STANDARD, high: 99_000_000 }, fast: null },
    });
    const r = await post(GOOD);
    expect(r.status).toBe(422);
    expect(String(r.body.error)).toContain("above the limit we allow for Monad");
    expect(buildForwardedBurn).not.toHaveBeenCalled();
  });

  it("refuses with 422 when the fees would take more than a tenth of a small transfer", async () => {
    const r = await post({ ...GOOD, amount: "0.05" });
    expect(r.status).toBe(422);
    expect(String(r.body.error)).toContain("Fees would take more than a tenth of this transfer");
    expect(buildForwardedBurn).not.toHaveBeenCalled();
  });

  it("refuses with 409 and the new fee when Circle's price went up since the page showed it", async () => {
    const r = await post({ ...GOOD, maxFee: "16777" });
    expect(r.status).toBe(409);
    expect(r.body.maxFee).toBe("16778");
    expect(r.body.error).toBe(
      "Circle's fee went up to 0.016778 USDC since it was shown. Check the new amount, then send again.",
    );
    expect(buildForwardedBurn).not.toHaveBeenCalled();
  });

  it("builds when the price went down, signing the lower fee", async () => {
    checkCircle.mockResolvedValue({
      ...healthy,
      tiers: { standard: { ...STANDARD, high: 12_000 }, fast: null },
    });
    const r = await post(GOOD);
    expect(r.status).toBe(200);
    expect(r.body.maxFee).toBe("12000");
  });
});

describe("POST /api/sui-evm/build: the Sui side refuses or fails", () => {
  it("refuses with 422 and both amounts when the wallet holds less USDC than it needs", async () => {
    buildForwardedBurn.mockRejectedValue(new InsufficientUsdcError(1_500_000n, 5_000_000n));
    const r = await post(GOOD);
    expect(r.status).toBe(422);
    // The route's wording today: the second amount has no unit after it.
    expect(r.body.error).toBe("That Sui address holds 1.50 USDC, less than 5.00.");
  });

  it("answers 502 with a plain sentence, and no detail, when the build fails for another reason", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    buildForwardedBurn.mockRejectedValue(new Error("grpc: connection reset by peer 10.0.0.7"));
    const r = await post(GOOD);
    expect(r.status).toBe(502);
    expect(r.body).toEqual({ error: "Could not prepare the transfer. Try again in a moment." });
    expect(log).toHaveBeenCalledWith("sui-evm build failed", expect.any(Error));
    log.mockRestore();
  });
});

describe("POST /api/sui-evm/build: Solana as the destination", () => {
  const SOLANA = { ...GOOD, chain: "solana", recipient: SOLANA_WALLET };

  it.each([
    ["the lookup answers with an error", () => Response.json({ error: "rpc" }, { status: 502 })],
    ["the lookup names no token account", () => Response.json({ status: "exists" })],
    [
      "the lookup's status is unknown",
      () => Response.json({ tokenAccount: SOLANA_TOKEN_ACCOUNT, status: "unknown" }),
    ],
  ])("refuses with 503 when %s, since the fee depends on the answer", async (_name, answer) => {
    solanaRecipient.mockResolvedValue(answer());
    const r = await post(SOLANA);
    expect(r.status).toBe(503);
    expect(String(r.body.error)).toContain("Nothing was burned; try again shortly.");
    expect(checkCircle).not.toHaveBeenCalled();
    expect(buildForwardedBurn).not.toHaveBeenCalled();
  });

  it("refuses with 503 when the lookup fails, even if its body looks complete", async () => {
    solanaRecipient.mockResolvedValue(
      Response.json({ tokenAccount: SOLANA_TOKEN_ACCOUNT, status: "exists" }, { status: 502 }),
    );
    const r = await post(SOLANA);
    expect(r.status).toBe(503);
    expect(buildForwardedBurn).not.toHaveBeenCalled();
  });

  it("refuses with 503 when the lookup throws", async () => {
    solanaRecipient.mockRejectedValue(new Error("offline"));
    const r = await post(SOLANA);
    expect(r.status).toBe(503);
    expect(buildForwardedBurn).not.toHaveBeenCalled();
  });
});

describe("POST /api/sui-evm/build: a good build", () => {
  it("builds a forwarded burn to Monad, field by field", async () => {
    const r = await post(GOOD);

    expect(r.status).toBe(200);
    // 5 USDC entered. Xebra's flat fee is 0.01 plus 0.01% of it, 10,500 units, taken out of the
    // 5; Circle's fee is on top of the burn, and what arrives is the burn less that fee.
    expect(r.body).toEqual({
      transaction: "UNSIGNED_TX",
      xebraFee: "10500",
      maxFee: "16778",
      received: "4972722",
      opensAccount: false,
    });
    expect(buildForwardedBurn).toHaveBeenCalledTimes(1);
    expect(buildForwardedBurn).toHaveBeenCalledWith(
      { node: "fake" },
      {
        sender: SENDER,
        amount: 4_989_500n,
        recipient: EVM,
        destinationDomain: 15,
        maxFee: 16_778n,
        fee: { address: FEE_ADDRESS, amount: 10_500n },
      },
    );
    // The health check asked Circle about Sui (8) to Monad, with the delivery ceiling and no
    // account setup.
    expect(checkCircle).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: "https://iris.test",
        sourceDomain: 8,
        destDomain: 15,
        includeRecipientSetup: false,
      }),
    );
  });

  it("trims spaces around the sender and the recipient", async () => {
    const r = await post({ ...GOOD, sender: `  ${SENDER} `, recipient: ` ${EVM}  ` });
    expect(r.status).toBe(200);
    expect(buildForwardedBurn).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ sender: SENDER, recipient: EVM }),
    );
  });

  it("builds a burn to Solana at the wallet's token account, and flags when Circle must open it", async () => {
    solanaRecipient.mockResolvedValue(
      Response.json({ tokenAccount: SOLANA_TOKEN_ACCOUNT, status: "missing" }),
    );
    const r = await post({ ...GOOD, chain: "solana", recipient: SOLANA_WALLET });

    expect(r.status).toBe(200);
    expect(r.body.opensAccount).toBe(true);
    expect(r.body.transaction).toBe("UNSIGNED_TX");
    expect(solanaRecipient).toHaveBeenCalledTimes(1);
    const asked = (solanaRecipient.mock.calls[0]?.[0] as Request).url;
    expect(asked).toBe(`http://internal/api/recipient?owner=${SOLANA_WALLET}`);

    const [, args] = buildForwardedBurn.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(args.destinationDomain).toBe(5);
    expect(args.recipient).toEqual({
      kind: "solana",
      tokenAccount: expect.stringMatching(/^0x[0-9a-f]{64}$/),
      createAccountFor: expect.stringMatching(/^0x[0-9a-f]{64}$/),
    });
    expect(checkCircle).toHaveBeenCalledWith(
      expect.objectContaining({ destDomain: 5, includeRecipientSetup: true }),
    );
  });

  it("does not ask Circle to open an account that exists", async () => {
    const r = await post({ ...GOOD, chain: "solana", recipient: SOLANA_WALLET });
    expect(r.status).toBe(200);
    expect(r.body.opensAccount).toBe(false);
    const [, args] = buildForwardedBurn.mock.calls[0] as [
      unknown,
      { recipient: Record<string, unknown> },
    ];
    expect(args.recipient.createAccountFor).toBeUndefined();
  });
});
