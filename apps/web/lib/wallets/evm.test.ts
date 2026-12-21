import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type Eip6963Detail,
  applyEvmEvent,
  connectEvm,
  evmEntries,
  legacyProvider,
  parseChainId,
  reduceAnnouncements,
  watchEvmWallets,
} from "./evm";
import type { Connection, Eip1193Provider, WalletEntry } from "./types";

const A = "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d";
const B = "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64";

type Call = { method: string; params?: unknown[] };

/** A provider that answers by method and records what it was asked. */
function provider(answers: Record<string, unknown | (() => unknown)>) {
  const calls: Call[] = [];
  const p: Eip1193Provider = {
    request: async (args) => {
      calls.push(args);
      const answer = answers[args.method];
      const value = typeof answer === "function" ? (answer as () => unknown)() : answer;
      return value;
    },
  };
  return { p, calls };
}

/** A provider whose `eth_requestAccounts` fails the way a wallet does: a plain object with a code. */
const refusing = (error: unknown): Eip1193Provider => ({
  request: async () => {
    throw error;
  },
});

const detail = (rdns: string, name: string, icon = "data:image/svg+xml;base64,AAAA") =>
  ({
    info: { uuid: rdns, name, icon, rdns },
    provider: provider({}).p,
  }) satisfies Eip6963Detail;

const entry: WalletEntry = {
  key: "evm:io.metamask",
  family: "evm",
  name: "MetaMask",
  icon: null,
  installed: true,
};

describe("evmEntries", () => {
  it("lists announced wallets by name, keyed by rdns, all installed", () => {
    let m = reduceAnnouncements(new Map(), detail("io.rabby", "rabby"));
    m = reduceAnnouncements(m, detail("io.metamask", "MetaMask"));
    m = reduceAnnouncements(m, detail("app.phantom", "Phantom"));
    const out = evmEntries(m, null);
    expect(out.map((e) => e.name)).toEqual(["MetaMask", "Phantom", "rabby"]);
    expect(out.map((e) => e.key)).toEqual(["evm:io.metamask", "evm:app.phantom", "evm:io.rabby"]);
    expect(out.every((e) => e.family === "evm" && e.installed)).toBe(true);
  });

  it("does not change the announcements it is given", () => {
    const m = reduceAnnouncements(new Map(), detail("io.metamask", "MetaMask"));
    const next = reduceAnnouncements(m, detail("app.phantom", "Phantom"));
    expect(m.size).toBe(1);
    expect(next.size).toBe(2);
    expect(next).not.toBe(m);
  });

  it("lists the unnamed fallback wallet with no icon", () => {
    expect(evmEntries(new Map(), { request: async () => null })).toEqual([
      { key: "evm:injected", family: "evm", name: "Browser wallet", icon: null, installed: true },
    ]);
  });
});

describe("legacyProvider", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is null outside a browser", () => {
    expect(legacyProvider()).toBeNull();
  });

  it("returns window.ethereum when it can answer requests", () => {
    const eth = provider({}).p;
    vi.stubGlobal("window", { ethereum: eth });
    expect(legacyProvider()).toBe(eth);
  });

  it("ignores a global that is not a provider", () => {
    for (const ethereum of [undefined, null, "metamask", 42, {}, { request: "yes" }]) {
      vi.stubGlobal("window", { ethereum });
      expect(legacyProvider(), String(ethereum)).toBeNull();
    }
  });
});

describe("watchEvmWallets", () => {
  /** A window that is just an event target, with wallets that announce when asked, as EIP-6963 says. */
  function fakeWindow(installed: Eip6963Detail[]) {
    const win = new EventTarget();
    win.addEventListener("eip6963:requestProvider", () => {
      for (const d of installed) announce(win, d);
    });
    return win;
  }
  const announce = (win: EventTarget, d: unknown) =>
    win.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: d }));

  afterEach(() => vi.unstubAllGlobals());

  it("asks wallets to announce, and lists the ones that were already there", () => {
    const win = fakeWindow([detail("io.metamask", "MetaMask"), detail("app.phantom", "Phantom")]);
    vi.stubGlobal("window", win);
    const seen: string[][] = [];
    watchEvmWallets((m) => seen.push([...m.keys()]));
    // The listener is attached before the request goes out, so a wallet that answers at once is heard.
    expect(seen).toEqual([["io.metamask"], ["io.metamask", "app.phantom"]]);
  });

  it("adds a wallet that loads later", () => {
    const win = fakeWindow([]);
    vi.stubGlobal("window", win);
    const seen: string[][] = [];
    watchEvmWallets((m) => seen.push([...m.keys()]));
    expect(seen).toEqual([]);
    announce(win, detail("io.rabby", "Rabby"));
    expect(seen).toEqual([["io.rabby"]]);
  });

  it("lists a wallet that announces twice once, with the latest provider", () => {
    const win = fakeWindow([]);
    vi.stubGlobal("window", win);
    let last: Map<string, Eip6963Detail> = new Map();
    watchEvmWallets((m) => {
      last = m;
    });
    const first = detail("io.metamask", "MetaMask");
    const second = detail("io.metamask", "MetaMask");
    announce(win, first);
    announce(win, second);
    expect(last.size).toBe(1);
    expect(last.get("io.metamask")?.provider).toBe(second.provider);
  });

  it("ignores a malformed announcement and keeps what it had", () => {
    const win = fakeWindow([]);
    vi.stubGlobal("window", win);
    let last: Map<string, Eip6963Detail> = new Map();
    watchEvmWallets((m) => {
      last = m;
    });
    announce(win, detail("io.metamask", "MetaMask"));
    announce(win, { info: { rdns: "x" }, provider: {} });
    announce(win, null);
    expect([...last.keys()]).toEqual(["io.metamask"]);
  });

  it("ignores a wallet that announces itself with no way to send it a request", () => {
    const win = fakeWindow([]);
    vi.stubGlobal("window", win);
    let last: Map<string, Eip6963Detail> = new Map();
    watchEvmWallets((m) => {
      last = m;
    });
    const good = detail("io.metamask", "MetaMask");
    announce(win, { info: good.info, provider: {} });
    announce(win, { info: good.info, provider: { request: "yes" } });
    announce(win, { info: good.info });
    expect(last.size).toBe(0);
    announce(win, good);
    expect([...last.keys()]).toEqual(["io.metamask"]);
  });

  it("hands over a new map each time, so an earlier one never changes under the caller", () => {
    const win = fakeWindow([]);
    vi.stubGlobal("window", win);
    const maps: Array<Map<string, Eip6963Detail>> = [];
    watchEvmWallets((m) => maps.push(m));
    announce(win, detail("io.metamask", "MetaMask"));
    announce(win, detail("app.phantom", "Phantom"));
    expect(maps.map((m) => m.size)).toEqual([1, 2]);
  });

  it("stops listening when told to", () => {
    const win = fakeWindow([]);
    vi.stubGlobal("window", win);
    const onChange = vi.fn();
    const stop = watchEvmWallets(onChange);
    announce(win, detail("io.metamask", "MetaMask"));
    expect(onChange).toHaveBeenCalledTimes(1);
    stop();
    announce(win, detail("app.phantom", "Phantom"));
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe("connectEvm", () => {
  it("asks for accounts and then the network, and nothing that changes the wallet", async () => {
    const { p, calls } = provider({ eth_requestAccounts: [A], eth_chainId: "0x1" });
    await connectEvm(entry, p);
    expect(calls).toEqual([{ method: "eth_requestAccounts" }, { method: "eth_chainId" }]);
  });

  it("carries the entry, the provider and the first of several accounts", async () => {
    const { p } = provider({ eth_requestAccounts: [A, B], eth_chainId: "0x2105" });
    const c = await connectEvm(entry, p);
    expect(c).toEqual({
      family: "evm",
      walletKey: "evm:io.metamask",
      walletName: "MetaMask",
      address: A,
      provider: p,
      chainId: 8453,
    });
    expect(c.provider).toBe(p);
  });

  it("accepts an address in lower case and keeps it as the wallet wrote it", async () => {
    const lower = A.toLowerCase();
    const { p } = provider({ eth_requestAccounts: [lower], eth_chainId: "0x1" });
    expect((await connectEvm(entry, p)).address).toBe(lower);
  });

  it.each([
    ["too short", `0x${"a".repeat(39)}`],
    ["too long", `0x${"a".repeat(41)}`],
    ["not hex", `0x${"g".repeat(40)}`],
    ["no prefix", "a".repeat(40)],
    ["empty", ""],
    ["a number", 5],
    ["null", null],
    ["an object", { address: A }],
  ])("refuses an account that is %s", async (_label, account) => {
    const { p } = provider({ eth_requestAccounts: [account], eth_chainId: "0x1" });
    await expect(connectEvm(entry, p)).rejects.toThrow("The wallet did not return an address.");
  });

  it("refuses a reply that is not a list of accounts", async () => {
    for (const reply of [undefined, null, A, { 0: A }, 7]) {
      const { p } = provider({ eth_requestAccounts: reply, eth_chainId: "0x1" });
      await expect(connectEvm(entry, p), String(reply)).rejects.toThrow(
        /did not return an address/,
      );
    }
  });

  it("looks only at the first account: a bad first one is not skipped for a good second one", async () => {
    const { p } = provider({ eth_requestAccounts: ["nope", A], eth_chainId: "0x1" });
    await expect(connectEvm(entry, p)).rejects.toThrow(/did not return an address/);
  });

  describe("when the person or the wallet refuses", () => {
    it.each([
      [4001, "You declined the request in your wallet."],
      [5000, "You declined the request in your wallet."],
      [4100, "Your wallet has not given this site access to that account."],
      [
        -32002,
        "Your wallet already has a request open. Finish or dismiss it there, then try again.",
      ],
    ])("says code %i in a sentence", async (code, sentence) => {
      // A wallet rejects with a plain object, not an Error.
      await expect(connectEvm(entry, refusing({ code, message: "raw" }))).rejects.toThrow(sentence);
    });

    it("understands a refusal with no code that says the user denied it", async () => {
      await expect(
        connectEvm(entry, refusing({ message: "MetaMask Tx Signature: User denied" })),
      ).rejects.toThrow("You declined the request in your wallet.");
    });

    it("passes a failure it has no sentence for through unchanged", async () => {
      const boom = new Error("Wallet is locked");
      await expect(connectEvm(entry, refusing(boom))).rejects.toBe(boom);
    });

    it("does not ask for the network once the wallet has refused", async () => {
      const calls: string[] = [];
      const p: Eip1193Provider = {
        request: async ({ method }) => {
          calls.push(method);
          throw { code: 4001 };
        },
      };
      await expect(connectEvm(entry, p)).rejects.toThrow(/declined/);
      expect(calls).toEqual(["eth_requestAccounts"]);
    });
  });

  describe("the network it connected on", () => {
    it.each([
      ["a hex string", "0x1", 1],
      ["with leading zeros", "0x0001", 1],
      ["upper-case digits", "0xA4B1", 42161],
      ["not hex", "mainnet", undefined],
      ["a bare decimal string", "8453", undefined],
      ["a number", 8453, undefined],
      ["zero", "0x0", undefined],
      ["too big to be exact", `0x${"f".repeat(20)}`, undefined],
      ["missing", undefined, undefined],
    ])("reads %s", async (_label, reply, expected) => {
      const { p } = provider({ eth_requestAccounts: [A], eth_chainId: reply });
      expect((await connectEvm(entry, p)).chainId).toBe(expected);
    });

    it("connects on a network the page does not use; refusing it is for whoever sends", async () => {
      const { p } = provider({ eth_requestAccounts: [A], eth_chainId: "0x89" });
      expect((await connectEvm(entry, p)).chainId).toBe(137);
    });

    it("still connects when asking for the network is refused, whatever the reason", async () => {
      const p: Eip1193Provider = {
        request: async ({ method }) => {
          if (method === "eth_chainId") throw { code: 4100 };
          return [A];
        },
      };
      const c = await connectEvm(entry, p);
      expect(c.address).toBe(A);
      expect(c.chainId).toBeUndefined();
    });
  });
});

describe("parseChainId", () => {
  it.each([
    ["0x1", 1],
    ["0xaa36a7", 11155111],
    ["0X1", undefined],
    ["0x", undefined],
    ["", undefined],
    [null, undefined],
    [{}, undefined],
  ])("reads %j as %j", (value, expected) => {
    expect(parseChainId(value)).toBe(expected);
  });
});

describe("applyEvmEvent: a switch inside the wallet", () => {
  const conn: Connection = {
    family: "evm",
    walletKey: "evm:io.metamask",
    walletName: "MetaMask",
    address: A,
    chainId: 1,
  };

  it("follows an account switch without touching the network, and returns a new object", () => {
    const next = applyEvmEvent(conn, { type: "accountsChanged", accounts: [B, A] });
    expect(next).toEqual({ ...conn, address: B });
    expect(next).not.toBe(conn);
    expect(conn.address).toBe(A);
  });

  it("looks only at the first account in the new list", () => {
    expect(applyEvmEvent(conn, { type: "accountsChanged", accounts: ["nope", B] })).toBeNull();
  });

  it("drops the connection for an account list that is not one", () => {
    for (const accounts of [undefined, null, B, { 0: B }, [null], [5]]) {
      expect(
        applyEvmEvent(conn, { type: "accountsChanged", accounts }),
        String(accounts),
      ).toBeNull();
    }
  });

  it("reports the same account again as the same account", () => {
    expect(applyEvmEvent(conn, { type: "accountsChanged", accounts: [A] })).toEqual(conn);
  });

  it("moves to a network the page does not use, so a send there can be refused", () => {
    expect(applyEvmEvent(conn, { type: "chainChanged", chainId: "0x89" })?.chainId).toBe(137);
  });

  it("follows a run of switches in the order they happened", () => {
    let c: Connection | null = conn;
    c = applyEvmEvent(c, { type: "chainChanged", chainId: "0xa" });
    c = applyEvmEvent(c, { type: "accountsChanged", accounts: [B] });
    c = applyEvmEvent(c, { type: "chainChanged", chainId: "0x1" });
    expect(c).toMatchObject({ address: B, chainId: 1, walletKey: "evm:io.metamask" });
  });

  it("stays disconnected once there is no connection, whatever the wallet says next", () => {
    expect(applyEvmEvent(null, { type: "accountsChanged", accounts: [A] })).toBeNull();
    expect(applyEvmEvent(null, { type: "chainChanged", chainId: "0x1" })).toBeNull();
  });
});
