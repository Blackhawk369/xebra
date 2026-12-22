import { Account, MuxedAccount } from "@stellar/stellar-sdk";
import { parseDeepLink, stellarDestination } from "@xebra/sdk/core";
import { describe, expect, it } from "vitest";
import {
  EVM_TX,
  RECIPIENT,
  SOLANA_WALLET,
  STELLAR_RECIPIENT,
  STELLAR_TX,
  SUI_SENDER,
  cfg,
  deps,
  depsIntoStellarAndSui,
  health,
} from "../api/fakes";
import { type Deps, buildTools } from "./tools";

async function call(d: Deps, name: string, args: Record<string, unknown> = {}) {
  const tool = buildTools(d).find((t) => t.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  return tool.run(args);
}
const text = (r: { content: Array<{ text: string }> }) => r.content[0]?.text ?? "";

describe("tool catalogue", () => {
  it("is read-only throughout and describes every input", () => {
    const tools = buildTools(deps());
    expect(tools.map((t) => t.name)).toEqual([
      "list_routes",
      "quote_transfer",
      "create_transfer_link",
      "get_transfer_status",
    ]);
    for (const t of tools) {
      expect(t.annotations.readOnlyHint).toBe(true);
      expect(t.annotations.destructiveHint).toBe(false);
      expect(t.description.length).toBeGreaterThan(40);
    }
  });
});

describe("list_routes", () => {
  it("lists Stellar's destinations and the routes around Arc", async () => {
    const res = await call(deps(), "list_routes");
    const routes = (
      res.structuredContent as { routes: Array<{ from: string; to: Array<{ id: string }> }> }
    ).routes;
    expect(routes.find((r) => r.from === "stellar")?.to.map((d) => d.id)).toEqual([
      "solana",
      "base",
    ]);
    expect(routes.find((r) => r.from === "arc")?.to.map((d) => d.id)).toEqual(["base"]);
  });

  it("says so when the contract could not be read", async () => {
    const res = await call(
      deps({
        stellarRoutes: async () => ({
          destinations: [stellarDestination("solana")],
          domains: null,
        }),
      }),
      "list_routes",
    );
    expect(text(res)).toContain("could not be read");
  });
});

describe("quote_transfer from Stellar", () => {
  it("applies the floor fee and Circle's delivery fee out of the amount", async () => {
    const res = await call(deps(), "quote_transfer", {
      from: "stellar",
      to: "base",
      amount: "100",
    });
    expect(res.isError).toBeUndefined();
    expect(res.structuredContent).toMatchObject({
      sent: "100.00",
      fee: "0.30",
      circleDeliveryFee: "0.02",
      xebraFee: "0.28",
      recipientReceives: "99.70",
      speed: "standard",
    });
  });

  it("charges the percentage once it passes the floor", async () => {
    const res = await call(deps(), "quote_transfer", {
      from: "stellar",
      to: "base",
      amount: "1000",
    });
    expect(res.structuredContent).toMatchObject({ fee: "1.00", recipientReceives: "999.00" });
  });

  it("asks for a larger amount when fees would pass a tenth", async () => {
    const d = deps({ circle: async () => health({}, 170_000) });
    const res = await call(d, "quote_transfer", { from: "stellar", to: "solana", amount: "1" });
    expect(res.isError).toBe(true);
    expect(text(res)).toMatch(/at least \d/);
  });

  it("refuses when Circle's fee is above what the contract allows", async () => {
    const d = deps({
      stellarRoutes: async () => ({
        destinations: [stellarDestination("base")],
        domains: new Map([[6, cfg(100_000n)]]),
      }),
    });
    const res = await call(d, "quote_transfer", { from: "stellar", to: "base", amount: "100" });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("above the limit");
  });

  it("refuses to price a route Circle reports down", async () => {
    const d = deps({
      circle: async () => health({ status: "down", reasons: ["Iris is not answering"] }),
    });
    const res = await call(d, "quote_transfer", { from: "stellar", to: "base", amount: "100" });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("Do not start one");
  });

  it("does not guess when the quote or the fee schedule cannot be read", async () => {
    expect(
      (
        await call(deps({ circle: async () => null }), "quote_transfer", {
          from: "stellar",
          to: "base",
          amount: "5",
        })
      ).isError,
    ).toBe(true);
    expect(
      (
        await call(deps({ feeParams: async () => null }), "quote_transfer", {
          from: "stellar",
          to: "base",
          amount: "5",
        })
      ).isError,
    ).toBe(true);
  });
});

describe("quote_transfer from an EVM chain", () => {
  it("prices both speeds where the chain has Fast", async () => {
    const d = deps({ evmRoutes: { arcSendsTo: [], arcReceivesFrom: ["base"] } });
    const res = await call(d, "quote_transfer", { from: "base", to: "arc", amount: "100" });
    expect(res.isError).toBeUndefined();
    const options = (res.structuredContent as { options: Array<{ speed: string }> }).options;
    expect(options.map((o) => o.speed)).toEqual(["standard", "fast"]);
  });

  it("prices Standard alone where the chain has no Fast", async () => {
    const res = await call(deps(), "quote_transfer", { from: "arc", to: "base", amount: "100" });
    expect(res.isError).toBeUndefined();
    const options = (res.structuredContent as { options: Array<{ speed: string }> }).options;
    expect(options.map((o) => o.speed)).toEqual(["standard"]);
  });
});

describe("input checks", () => {
  it("rejects routes that are not offered and ids it does not know", async () => {
    expect(
      (await call(deps(), "quote_transfer", { from: "base", to: "arc", amount: "5" })).isError,
    ).toBe(true);
    expect(
      (await call(deps(), "quote_transfer", { from: "stellar", to: "bitcoin", amount: "5" }))
        .isError,
    ).toBe(true);
    expect(
      (await call(deps(), "quote_transfer", { from: "stellar", to: "monad", amount: "5" })).isError,
    ).toBe(true);
  });

  it("rejects amounts that are not plain positive USDC", async () => {
    for (const amount of ["0", "-1", "abc", "1.1234567", "", 5, null]) {
      const res = await call(deps(), "quote_transfer", { from: "stellar", to: "base", amount });
      expect(res.isError).toBe(true);
    }
  });

  it("takes chain ids in any case", async () => {
    const res = await call(deps(), "quote_transfer", {
      from: "STELLAR",
      to: "Base",
      amount: "100",
    });
    expect(res.isError).toBeUndefined();
  });
});

describe("create_transfer_link", () => {
  it("builds a prefilled link and says the person signs it themselves", async () => {
    const res = await call(deps(), "create_transfer_link", {
      from: "stellar",
      to: "base",
      amount: "25.5",
      recipient: RECIPIENT,
    });
    expect(res.isError).toBeUndefined();
    const url = new URL((res.structuredContent as { url: string }).url);
    expect(url.origin).toBe("https://xebra.exchange");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      from: "stellar",
      to: "base",
      amount: "25.50",
      recipient: RECIPIENT,
    });
    expect(text(res)).toContain("Check the amount and recipient");
  });

  it("works without a recipient, and accepts a Solana wallet for Solana", async () => {
    expect(
      (await call(deps(), "create_transfer_link", { from: "stellar", to: "base", amount: "5" }))
        .isError,
    ).toBeUndefined();
    const sol = await call(deps(), "create_transfer_link", {
      from: "stellar",
      to: "solana",
      amount: "5",
      recipient: SOLANA_WALLET,
    });
    expect(sol.isError).toBeUndefined();
  });

  it("refuses a recipient that is wrong for the destination chain", async () => {
    const res = await call(deps(), "create_transfer_link", {
      from: "stellar",
      to: "base",
      amount: "5",
      recipient: SOLANA_WALLET,
    });
    expect(res.isError).toBe(true);
    const wrong = await call(deps(), "create_transfer_link", {
      from: "stellar",
      to: "solana",
      amount: "5",
      recipient: RECIPIENT,
    });
    expect(wrong.isError).toBe(true);
  });

  it("never lets a recipient smuggle extra parameters into the link", async () => {
    const res = await call(deps(), "create_transfer_link", {
      from: "stellar",
      to: "base",
      amount: "5",
      recipient: `${RECIPIENT}&to=solana`,
    });
    expect(res.isError).toBe(true);
  });

  it("refuses a route that is not offered", async () => {
    const res = await call(deps(), "create_transfer_link", {
      from: "stellar",
      to: "monad",
      amount: "5",
    });
    expect(res.isError).toBe(true);
  });

  it("builds no link from Solana, which the page can open but these tools do not price", async () => {
    for (const to of ["base", "stellar"]) {
      const res = await call(deps(), "create_transfer_link", { from: "solana", to, amount: "5" });
      expect(res.isError).toBe(true);
    }
  });
});

describe("get_transfer_status", () => {
  it("reports Circle's state for a Stellar burn", async () => {
    const res = await call(deps(), "get_transfer_status", { tx: STELLAR_TX });
    expect(text(res)).toContain("forwarding");
  });

  it("checks the hash against the source's own form", async () => {
    expect((await call(deps(), "get_transfer_status", { tx: EVM_TX })).isError).toBe(true);
    expect(
      (await call(deps(), "get_transfer_status", { tx: STELLAR_TX, from: "arc" })).isError,
    ).toBe(true);
    expect(
      (await call(deps(), "get_transfer_status", { tx: EVM_TX, from: "arc" })).isError,
    ).toBeUndefined();
  });

  it("points a failed delivery at /claim", async () => {
    const d = deps({
      delivery: async () => ({
        status: "known",
        state: "claimable",
        forwardTxHash: null,
        reason: "x".repeat(500),
      }),
    });
    const res = await call(d, "get_transfer_status", { tx: STELLAR_TX });
    expect(text(res)).toContain(`https://xebra.exchange/claim?tx=${STELLAR_TX}`);
    expect(((res.structuredContent as { reason: string }).reason ?? "").length).toBe(200);
  });

  it("says an unreadable status is not a failed transfer", async () => {
    const res = await call(
      deps({ delivery: async () => ({ status: "unknown", reason: "x" }) }),
      "get_transfer_status",
      { tx: STELLAR_TX },
    );
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("does not mean the transfer failed");
  });
});

/**
 * Stellar and Sui as destinations, which `/v1` already quotes: Base into Stellar and Sui (Xebra's
 * relayer completes them, Circle charges nothing), and Stellar into Sui.
 */
/** A real muxed address: the account's own, with deposit id 1234. */
const muxed = (g: string) => new MuxedAccount(new Account(g, "0"), "1234").accountId();
const intoStellarAndSui = () => depsIntoStellarAndSui();
const SUI_ADDRESS_OK = `0x${"ab".repeat(32)}`;

describe("list_routes into Stellar and Sui", () => {
  it("offers Stellar and Sui from Base, and Sui from Stellar, as the service does", async () => {
    const res = await call(intoStellarAndSui(), "list_routes");
    const routes = (
      res.structuredContent as { routes: Array<{ from: string; to: Array<{ id: string }> }> }
    ).routes;
    expect(routes.find((r) => r.from === "base")?.to.map((d) => d.id)).toEqual(["stellar", "sui"]);
    expect(routes.find((r) => r.from === "stellar")?.to.map((d) => d.id)).toEqual([
      "solana",
      "base",
      "sui",
    ]);
    expect(text(res)).toContain("From Base (base) to: Stellar (stellar), Sui (sui)");
  });
});

describe("quote_transfer into Stellar and Sui", () => {
  it.each(["stellar", "sui"])(
    "prices Base to %s from the quote's own figures, Standard only",
    async (to) => {
      const res = await call(intoStellarAndSui(), "quote_transfer", {
        from: "base",
        to,
        amount: "20",
      });
      expect(res.isError).toBeUndefined();
      // 20 USDC: Xebra's flat fee is 0.01 plus 0.01%, 0.012; Circle charges nothing here.
      expect(res.structuredContent).toMatchObject({
        from: "base",
        to,
        sent: "20.00",
        options: [{ speed: "standard", fee: "0.012", received: "19.988" }],
      });
      expect(text(res)).toContain(
        `Sending 20.00 USDC from Base to ${to === "sui" ? "Sui" : "Stellar"}:`,
      );
      expect(text(res)).toContain("standard: fee 0.012 USDC, recipient receives about 19.988 USDC");
      expect(text(res)).toContain("Xebra's relayer finishes the transfer");
      expect(text(res)).toContain("xebra.exchange/claim");
    },
  );

  it("prices Stellar to Sui with the contract's figures", async () => {
    const res = await call(intoStellarAndSui(), "quote_transfer", {
      from: "stellar",
      to: "sui",
      amount: "20",
    });
    expect(res.isError).toBeUndefined();
    expect(res.structuredContent).toMatchObject({
      from: "stellar",
      to: "sui",
      sent: "20.00",
      fee: "0.30",
      xebraFee: "0.30",
      recipientReceives: "19.70",
      speed: "standard",
    });
    expect(text(res)).toContain("from Stellar to Sui");
  });

  it("says the minimum, which leaves a 1 USDC burn after Xebra's fee, when the amount is too small to relay", async () => {
    const res = await call(intoStellarAndSui(), "quote_transfer", {
      from: "base",
      to: "stellar",
      amount: "0.5",
    });
    expect(text(res)).toContain("Send at least 1.010101 USDC from Base to Stellar.");
    expect((res.structuredContent as { options: unknown[] }).options).toEqual([]);
  });

  it("takes the new ids in any case", async () => {
    const res = await call(intoStellarAndSui(), "quote_transfer", {
      from: "Base",
      to: " STELLAR ",
      amount: "20",
    });
    expect(res.isError).toBeUndefined();
  });

  it("refuses them while the build does not offer the route, in the service's words", async () => {
    for (const to of ["stellar", "sui"]) {
      const res = await call(deps(), "quote_transfer", { from: "base", to, amount: "20" });
      expect(res.isError).toBe(true);
      expect(text(res)).toContain("Call list_routes for what is live.");
    }
  });

  it("refuses Stellar to Stellar, which no route offers", async () => {
    const res = await call(intoStellarAndSui(), "quote_transfer", {
      from: "stellar",
      to: "stellar",
      amount: "5",
    });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("does not send from Stellar to Stellar");
  });

  it("still refuses a chain id it does not know", async () => {
    const res = await call(intoStellarAndSui(), "quote_transfer", {
      from: "base",
      to: "bitcoin",
      amount: "20",
    });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("chain ids from list_routes");
  });
});

describe("create_transfer_link into Stellar and Sui", () => {
  const link = (args: Record<string, unknown>) =>
    call(intoStellarAndSui(), "create_transfer_link", { amount: "20", ...args });

  it.each([
    [
      "from Base to a Stellar account (G...)",
      { from: "base", to: "stellar", recipient: STELLAR_RECIPIENT },
    ],
    [
      "from Base to an exchange deposit address (M...)",
      { from: "base", to: "stellar", recipient: muxed(STELLAR_RECIPIENT) },
    ],
    ["from Base to a Sui address", { from: "base", to: "sui", recipient: SUI_ADDRESS_OK }],
    ["from Base to a SuiNS name", { from: "base", to: "sui", recipient: "alice.sui" }],
    ["from Base to a SuiNS name written @alice", { from: "base", to: "sui", recipient: "@alice" }],
    ["from Stellar to a Sui address", { from: "stellar", to: "sui", recipient: SUI_ADDRESS_OK }],
    ["with no recipient", { from: "base", to: "stellar" }],
  ] as Array<[string, { from: string; to: string; recipient?: string }]>)(
    "builds a link %s that the page reads back whole",
    async (_name, args) => {
      const res = await link(args);
      expect(res.isError).toBeUndefined();
      const url = new URL((res.structuredContent as { url: string }).url);
      expect(url.origin).toBe("https://xebra.exchange");
      expect(url.hash).toBe("#bridge");
      // What the bridge page does with the link: nothing the tool wrote is dropped.
      expect(parseDeepLink(url.search)).toEqual({
        from: args.from,
        to: args.to,
        amount: "20.00",
        ...(args.recipient ? { recipient: args.recipient } : {}),
      });
    },
  );

  it.each([
    [
      "a Stellar address that is misspelt",
      "stellar",
      `${STELLAR_RECIPIENT.slice(0, -1)}${STELLAR_RECIPIENT.endsWith("A") ? "B" : "A"}`,
      "base",
    ],
    ["an EVM address for Stellar", "stellar", RECIPIENT, "base"],
    ["a Soroban contract (C...) for Stellar", "stellar", `C${STELLAR_RECIPIENT.slice(1)}`, "base"],
    ["a Sui address one character short", "sui", SUI_ADDRESS_OK.slice(0, -1), "base"],
    ["a Sui address with a non-hex character", "sui", `0x${"zz".repeat(32)}`, "base"],
    ["the all-zero Sui address", "sui", `0x${"0".repeat(64)}`, "base"],
    ["a Stellar address for Sui", "sui", STELLAR_RECIPIENT, "base"],
    ["a Sui address for Stellar", "stellar", SUI_SENDER, "base"],
    ["text that is not a SuiNS name", "sui", "not a name", "base"],
    ["an EVM address on a Stellar to Sui link", "sui", RECIPIENT, "stellar"],
  ])("refuses %s", async (_name, to, recipient, from) => {
    const res = await link({ from, to, recipient });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain(`That is not a valid ${to === "sui" ? "Sui" : "Stellar"} address`);
    expect(res.structuredContent).toBeUndefined();
  });

  it("names the form a Stellar recipient must take", async () => {
    const res = await link({ from: "base", to: "stellar", recipient: RECIPIENT });
    expect(text(res)).toContain("starting with G, or an exchange deposit address starting with M");
  });

  it("tells the person the page looks a SuiNS name up, and a plain address needs no such note", async () => {
    const named = await link({ from: "base", to: "sui", recipient: "alice.sui" });
    expect(text(named)).toContain("The page looks the SuiNS name up");
    const plain = await link({ from: "base", to: "sui", recipient: SUI_ADDRESS_OK });
    expect(text(plain)).not.toContain("SuiNS");
  });

  it("never lets a recipient smuggle extra parameters into a Stellar or Sui link", async () => {
    for (const [to, recipient] of [
      ["stellar", `${STELLAR_RECIPIENT}&to=solana`],
      ["sui", `${SUI_ADDRESS_OK}&to=solana`],
      ["sui", "alice.sui&to=solana"],
    ] as const) {
      expect((await link({ from: "base", to, recipient })).isError).toBe(true);
    }
  });

  it("refuses a link for a route the build does not offer", async () => {
    const res = await call(deps(), "create_transfer_link", {
      from: "base",
      to: "stellar",
      amount: "20",
      recipient: STELLAR_RECIPIENT,
    });
    expect(res.isError).toBe(true);
  });
});
