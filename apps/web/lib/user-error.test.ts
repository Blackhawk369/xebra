import { readFileSync } from "node:fs";
import type { OftErrorCode } from "@xebra/sdk/core";
import { describe, expect, it } from "vitest";
import { CHAIN_NAMES } from "../components/bridge/chain-glyph";
import { COINS } from "./coins";
import {
  describeError,
  fromClassified,
  isReadable,
  messageError,
  oftUserError,
} from "./user-error";
import { VERIFIED_STELLAR_WALLETS } from "./wallets/stellar";

const STELLAR = { wallet: "Freighter", chain: "Stellar", feeToken: "XLM" };

/** Banned words from `user-error.ts`'s tone rules. */
const BANNED_WORDS = [
  "invalid",
  "illegal",
  "oops",
  "sorry",
  "please",
  "console",
  "error code",
] as const;

/** Nothing a person reads should send them to developer tools or use words we avoid. */
function expectPlain(e: { title: string; body: string; steps: string[] }) {
  const text = [e.title, e.body, ...e.steps].join(" ");
  expect(text).not.toMatch(/console|\[xebra\]|invalid|illegal|oops|sorry|please|error code/i);
}

describe("describeError", () => {
  it("tells someone whose Freighter is not connected what to do, and that nothing moved", () => {
    const e = describeError(new Error("Freighter is not connected"), STELLAR);
    expect(e.title).toBe("Freighter isn't connected");
    expect(e.body).toMatch(/nothing was signed/i);
    expect(e.steps[0]).toBe("Open Freighter and unlock it.");
    expect(e.steps).toContain("Send again.");
    expect(e.funds).toBe("unmoved");
    expect(e.detail).toBe("Freighter is not connected");
    expectPlain(e);
  });

  it("reads a wallet kit's plain-object rejection too", () => {
    const e = describeError({ error: { code: -1, message: "Wallet is locked" } }, STELLAR);
    expect(e.title).toBe("Freighter isn't connected");
  });

  it("shows a cancel calmly, as the person's choice", () => {
    const e = describeError({ code: 4001, message: "User rejected the request." }, STELLAR);
    expect(e.tone).toBe("info");
    expect(e.title).toBe("You cancelled in Freighter");
    expect(e.detail).toBe("");
    expectPlain(e);
  });

  it("never says nothing moved when a signed transaction may have gone out", () => {
    const hash = "a".repeat(64);
    const err = Object.assign(new Error(`Submitting the burn failed. Check transaction ${hash}`), {
      name: "UncertainSubmitError",
      txHash: hash,
    });
    const e = describeError(err, STELLAR);
    expect(e.funds).toBe("uncertain");
    expect(e.txHash).toBe(hash);
    expect(e.steps.join(" ")).toMatch(/only if it never arrived/i);
    expectPlain(e);
  });

  it("treats an EVM burn the wallet may have broadcast the same way", () => {
    const err = Object.assign(new Error("connection dropped"), { mayHaveSent: true });
    const e = describeError(err, { wallet: "MetaMask", chain: "Base" });
    expect(e.funds).toBe("uncertain");
    expect(e.steps[0]).toBe("Check the activity in MetaMask for this transfer.");
  });

  it("names the fee token when the wallet is short", () => {
    const e = describeError(new Error("txInsufficientBalance"), STELLAR);
    expect(e.title).toBe("Not enough in your wallet");
    expect(e.body).toMatch(/XLM/);
  });

  it("keeps a Soroban diagnostic log out of the message and in the details", () => {
    const log =
      'HostError: Error(Contract, #7)\n\nEvent log (newest first):\n   0: [Diagnostic Event] contract:CCPV…, topics:[error, Error(Contract, #7)], data:"escalating error to panic"';
    const e = describeError(new Error(log), STELLAR);
    expect(e.body).not.toContain("HostError");
    expect(e.detail).toContain("Error(Contract, #7)");
    expectPlain(e);
  });

  it("shows one of the app's own readable sentences as the body", () => {
    const text = "The bridge rejected this transfer (code 7). Nothing was sent.";
    const e = describeError(new Error(text), STELLAR);
    expect(e.body).toBe(text);
  });

  it("says 'your wallet' when the wallet's name is not known", () => {
    const e = describeError(new Error("not installed"));
    expect(e.title).toBe("Your wallet isn't connected");
    expect(e.steps[0]).toBe("Open your wallet and unlock it.");
  });
});

describe("fromClassified", () => {
  it("prefers a form's own explanation over the classifier's generic sentence", () => {
    const e = fromClassified(
      {
        kind: "timeout",
        message: "Solana did not confirm the burn within 90 seconds. It may still land.",
        maybeSent: true,
        raw: "TransactionExpiredTimeoutError: ...",
      },
      { wallet: "Phantom", chain: "Solana" },
    );
    expect(e.body).toBe("Solana did not confirm the burn within 90 seconds. It may still land.");
    expect(e.funds).toBe("uncertain");
  });

  it("uses its own wording over the classifier's", () => {
    const e = fromClassified({
      kind: "network",
      message: "A network error occurred while communicating with the network.",
      maybeSent: true,
      raw: "fetch failed",
    });
    expect(e.body).not.toMatch(/A network error occurred/);
  });
});

describe("messageError", () => {
  it("does not repeat 'nothing was sent' when the sentence already says it", () => {
    const e = messageError(
      "We could not get Circle's delivery fee just now, so nothing was sent.",
      {
        title: "We couldn't get the delivery fee",
      },
    );
    expect(e.funds).toBeNull();
    expect(e.title).toBe("We couldn't get the delivery fee");
  });
});

describe("isReadable", () => {
  it.each([
    ["Freighter is not connected", true],
    ['{"code":-32603}', false],
    ["TypeError: Cannot read properties of undefined", false],
    ["line one\nline two", false],
    [`0x${"ab".repeat(32)} reverted`, false],
  ])("%s → %s", (text, ok) => {
    expect(isReadable(text)).toBe(ok);
  });
});

describe("tone rules, glossary, and PR template", () => {
  const userErrorSource = readFileSync(new URL("./user-error.ts", import.meta.url), "utf8");
  const glossary = readFileSync(new URL("../../../docs/i18n/glossary.md", import.meta.url), "utf8");
  const prTemplate = readFileSync(
    new URL("../../../.github/PULL_REQUEST_TEMPLATE.md", import.meta.url),
    "utf8",
  );

  it("keeps every built-in error kind free of banned words", () => {
    const kinds = [
      "declined",
      "popup",
      "pending",
      "wrong_network",
      "funds",
      "onchain",
      "network",
      "timeout",
      "unknown",
    ] as const;

    for (const kind of kinds) {
      const err = fromClassified(
        { kind, message: "raw", maybeSent: kind === "network" || kind === "timeout", raw: "raw" },
        STELLAR,
      );
      expectPlain(err);
    }
  });

  it("keeps the banned words list aligned between user-error.ts and docs/i18n/glossary.md", () => {
    expect(userErrorSource).toContain("docs/i18n/glossary.md");
    for (const word of BANNED_WORDS) {
      expect(userErrorSource).toContain(`"${word}"`);
      expect(glossary).toContain(`\`${word}\``);
    }
  });

  it("covers the core terms and do-not-translate entries in docs/i18n/glossary.md", () => {
    for (const term of ["Send", "Receiver", "Wallet", "Network", "Fee", "Claim"]) {
      expect(glossary).toContain(`**${term}**`);
    }
    expect(glossary).toContain("`Xebra`");
    for (const coin of COINS) {
      expect(glossary).toContain(`\`${coin.symbol}\``);
    }
    for (const chainName of Object.values(CHAIN_NAMES)) {
      expect(glossary).toContain(`\`${chainName}\``);
    }
    for (const wallet of VERIFIED_STELLAR_WALLETS) {
      expect(glossary).toContain(`\`${wallet.name}\``);
    }
  });

  it("requires native-speaker review in the PR template", () => {
    expect(prTemplate).toContain("- [ ] Translation reviewed by a native speaker (name or handle)");
  });
});

describe("oftUserError", () => {
  // Every code the SDK raises, so a new one fails here until it has words.
  const codes: Record<OftErrorCode, true> = {
    no_route: true,
    bad_amount: true,
    bad_recipient: true,
    recipient_cannot_receive: true,
    paused: true,
    send_limit: true,
    insufficient_balance: true,
    insufficient_fee: true,
    quote_failed: true,
  };

  it.each(Object.keys(codes) as OftErrorCode[])(
    "says nothing moved, in plain words, for %s",
    (code) => {
      const e = oftUserError(code, { coin: "USDT0", to: "Ethereum", feeToken: "XLM" });
      expect(e.funds).toBe("unmoved");
      expect(e.body).toContain("Nothing left your wallet");
      expect(e.steps.length).toBeGreaterThan(0);
      expectPlain(e);
      for (const word of BANNED_WORDS) {
        expect([e.title, e.body, ...e.steps].join(" ").toLowerCase()).not.toContain(word);
      }
    },
  );

  it("names the coin and the fee coin it was given", () => {
    expect(oftUserError("insufficient_fee", { feeToken: "ETH" }).title).toBe(
      "Not enough ETH for the delivery fee",
    );
    expect(oftUserError("paused", { coin: "PYUSD" }).title).toBe("PYUSD sends are paused");
  });
});
