import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  SOLANA_MAINNET,
  canSignSolana,
  connectSolana,
  isSolanaWallet,
  pickSolanaAccount,
  sendSolanaTransaction,
  solanaEntries,
  watchSolanaWallets,
} from "./solana";
import type { WalletEntry } from "./types";

// The registry is the Wallet Standard's own, which listens on `window`; a fake one stands in.
vi.mock("@wallet-standard/app", () => ({ getWallets: vi.fn() }));

const ICON = "data:image/png;base64,AAAA";

const account = (address: string, chains: string[] = ["solana:mainnet"]) =>
  ({ address, chains }) as unknown as WalletAccount;

type Features = Record<string, unknown>;

function wallet(
  name: string,
  {
    chains = ["solana:mainnet"],
    features = {},
    accounts = [],
    icon = ICON,
  }: { chains?: string[]; features?: Features; accounts?: WalletAccount[]; icon?: string } = {},
): Wallet {
  return { name, icon, version: "1.0.0", chains, features, accounts } as unknown as Wallet;
}

/** A wallet whose `standard:connect` answers with `accounts`, or fails with `error`. */
function connectable(
  name: string,
  answer: { accounts: WalletAccount[] } | { error: unknown },
  walletAccounts: WalletAccount[] = [],
) {
  const connect = vi.fn(async () => {
    if ("error" in answer) throw answer.error;
    return { accounts: answer.accounts };
  });
  return {
    w: wallet(name, { features: { "standard:connect": { connect } }, accounts: walletAccounts }),
    connect,
  };
}

const entry = (name: string): WalletEntry => ({
  key: `solana:${name}`,
  family: "solana",
  name,
  icon: null,
  installed: true,
});

describe("solanaEntries", () => {
  const connectFeature = { "standard:connect": {} };

  it("lists Solana wallets that can connect, by name, keyed by name, all installed", () => {
    const out = solanaEntries([
      wallet("Solflare", { features: connectFeature }),
      wallet("Backpack", { features: connectFeature }),
      wallet("Phantom", { features: connectFeature }),
    ]);
    expect(out.map((e) => e.key)).toEqual(["solana:Backpack", "solana:Phantom", "solana:Solflare"]);
    expect(out.every((e) => e.family === "solana" && e.installed)).toBe(true);
  });

  it("lists a wallet on any Solana cluster, and a multi-chain wallet once", () => {
    const out = solanaEntries([
      wallet("Dev", { chains: ["solana:devnet"], features: connectFeature }),
      wallet("Multi", {
        chains: ["eip155:1", "solana:mainnet", "solana:devnet"],
        features: connectFeature,
      }),
    ]);
    expect(out.map((e) => e.name)).toEqual(["Dev", "Multi"]);
  });

  it("leaves out a wallet whose chain only looks like Solana", () => {
    expect(
      solanaEntries([
        wallet("Odd", { chains: ["solanaish:mainnet", "my-solana:x"], features: connectFeature }),
      ]),
    ).toEqual([]);
  });

  it("keeps a data: or https: icon and drops anything else", () => {
    const out = solanaEntries(
      [
        "data:image/svg+xml;base64,AA",
        "https://x/i.png",
        "http://x/i.png",
        "javascript:alert(1)",
        "",
      ].map((icon, i) => wallet(`W${i}`, { features: connectFeature, icon })),
    );
    expect(out.map((e) => e.icon)).toEqual([
      "data:image/svg+xml;base64,AA",
      "https://x/i.png",
      null,
      null,
      null,
    ]);
  });
});

describe("pickSolanaAccount", () => {
  it("takes the first Solana account, not the first account", () => {
    const picked = pickSolanaAccount([
      account("0xabc", ["eip155:1"]),
      account("First", ["solana:mainnet"]),
      account("Second", ["solana:mainnet"]),
    ]);
    expect(picked?.address).toBe("First");
  });

  it("is null for no accounts, or none on Solana", () => {
    expect(pickSolanaAccount([])).toBeNull();
    expect(pickSolanaAccount([account("0xabc", ["eip155:1"]), account("x", [])])).toBeNull();
  });
});

describe("watchSolanaWallets", () => {
  /** A registry with the Wallet Standard's shape: `get`, and `on` returning an unsubscribe. */
  function registry(initial: Wallet[]) {
    let list = initial;
    const handlers: Record<"register" | "unregister", Set<() => void>> = {
      register: new Set(),
      unregister: new Set(),
    };
    return {
      handlers,
      api: {
        get: () => list,
        on: (event: "register" | "unregister", fn: () => void) => {
          handlers[event].add(fn);
          return () => void handlers[event].delete(fn);
        },
      },
      add(w: Wallet) {
        list = [...list, w];
        for (const fn of handlers.register) fn();
      },
      remove(w: Wallet) {
        list = list.filter((x) => x !== w);
        for (const fn of handlers.unregister) fn();
      },
    };
  }
  const names = (ws: Wallet[]) => ws.map((w) => w.name);
  const use = (r: ReturnType<typeof registry>) =>
    vi.mocked(getWallets).mockReturnValue(r.api as unknown as ReturnType<typeof getWallets>);

  beforeEach(() => {
    vi.mocked(getWallets).mockReset();
  });

  it("reports the wallets that are already registered, at once", () => {
    const r = registry([wallet("Phantom")]);
    use(r);
    const seen: string[][] = [];
    watchSolanaWallets((ws) => seen.push(names(ws)));
    expect(seen).toEqual([["Phantom"]]);
  });

  it("reports again when a wallet registers or leaves", () => {
    const r = registry([]);
    use(r);
    const seen: string[][] = [];
    watchSolanaWallets((ws) => seen.push(names(ws)));
    const backpack = wallet("Backpack");
    r.add(wallet("Phantom"));
    r.add(backpack);
    r.remove(backpack);
    expect(seen).toEqual([[], ["Phantom"], ["Phantom", "Backpack"], ["Phantom"]]);
  });

  it("hands over a copy, so changing it does not change the registry", () => {
    const r = registry([wallet("Phantom")]);
    use(r);
    let got: Wallet[] = [];
    watchSolanaWallets((ws) => {
      got = ws;
    });
    got.push(wallet("Intruder"));
    expect(names(r.api.get())).toEqual(["Phantom"]);
  });

  it("stops listening to both events when told to", () => {
    const r = registry([]);
    use(r);
    const onChange = vi.fn();
    const stop = watchSolanaWallets(onChange);
    expect(r.handlers.register.size).toBe(1);
    expect(r.handlers.unregister.size).toBe(1);
    stop();
    expect(r.handlers.register.size).toBe(0);
    expect(r.handlers.unregister.size).toBe(0);
    r.add(wallet("Late"));
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe("connectSolana", () => {
  it("connects and returns the account's address under the entry's name and key", async () => {
    const { w, connect } = connectable("Phantom", { accounts: [account("SoLAddr1")] });
    const c = await connectSolana(entry("Phantom"), w);
    expect(c).toEqual({
      family: "solana",
      walletKey: "solana:Phantom",
      walletName: "Phantom",
      address: "SoLAddr1",
    });
    expect(connect).toHaveBeenCalledTimes(1);
    // Not silent: connecting is the person's own action, so the wallet may ask.
    expect(connect).toHaveBeenCalledWith();
  });

  it("skips accounts on other chains and takes the first Solana one", async () => {
    const { w } = connectable("Multi", {
      accounts: [account("0xabc", ["eip155:1"]), account("Sol1"), account("Sol2")],
    });
    expect((await connectSolana(entry("Multi"), w)).address).toBe("Sol1");
  });

  it("falls back to the accounts the wallet already holds when connect returns none", async () => {
    const { w } = connectable("Backpack", { accounts: [] }, [account("Held1")]);
    expect((await connectSolana(entry("Backpack"), w)).address).toBe("Held1");
  });

  it("does not look at held accounts when connect returned some, even if none is on Solana", async () => {
    const { w } = connectable("Odd", { accounts: [account("0xabc", ["eip155:1"])] }, [
      account("Held1"),
    ]);
    await expect(connectSolana(entry("Odd"), w)).rejects.toThrow(
      "Odd did not share a Solana account.",
    );
  });

  it("says so when the wallet shares no Solana account at all", async () => {
    const { w } = connectable("Empty", { accounts: [] });
    await expect(connectSolana(entry("Empty"), w)).rejects.toThrow(
      "Empty did not share a Solana account.",
    );
  });

  it("says so when the wallet cannot connect", async () => {
    await expect(connectSolana(entry("Bare"), wallet("Bare"))).rejects.toThrow(
      "Bare cannot connect.",
    );
  });

  describe("when the person refuses", () => {
    it("passes the wallet's own refusal through unchanged", async () => {
      const refusal = new Error("User rejected the request.");
      const { w } = connectable("Phantom", { error: refusal });
      await expect(connectSolana(entry("Phantom"), w)).rejects.toBe(refusal);
    });

    it("passes a refusal that is not an Error through unchanged", async () => {
      const refusal = { code: 4001, message: "User rejected the request." };
      const { w } = connectable("Phantom", { error: refusal });
      await expect(connectSolana(entry("Phantom"), w)).rejects.toBe(refusal);
    });
  });

  describe("when the person switches account in the wallet", () => {
    it("gives the new address the next time it connects, and remembers nothing", async () => {
      let current = account("First");
      const connect = vi.fn(async () => ({ accounts: [current] }));
      const w = wallet("Phantom", { features: { "standard:connect": { connect } } });
      expect((await connectSolana(entry("Phantom"), w)).address).toBe("First");
      current = account("Second");
      expect((await connectSolana(entry("Phantom"), w)).address).toBe("Second");
      expect(connect).toHaveBeenCalledTimes(2);
    });
  });
});

describe("signing: which account, and which network", () => {
  const tx = new Uint8Array([1, 2, 3]);
  const never = async () => {
    throw new Error("send should not be called");
  };

  it("signs with the account that matches the address, not the first one the wallet holds", async () => {
    const mine = account("Second");
    const signAndSendTransaction = vi.fn(async () => [{ signature: new Uint8Array([0, 1]) }]);
    const w = wallet("Phantom", {
      accounts: [account("First"), mine],
      features: { "solana:signAndSendTransaction": { signAndSendTransaction } },
    });
    await sendSolanaTransaction(w, "Second", tx, never);
    const [input] = (signAndSendTransaction.mock.calls[0] ?? []) as unknown as [
      { account: WalletAccount },
    ];
    expect(input.account).toBe(mine);
  });

  it("refuses once the wallet has switched away from the connected address", async () => {
    const signAndSendTransaction = vi.fn();
    const w = wallet("Phantom", {
      accounts: [account("Switched")],
      features: { "solana:signAndSendTransaction": { signAndSendTransaction } },
    });
    await expect(sendSolanaTransaction(w, "Original", tx, never)).rejects.toThrow(
      "Phantom is no longer connected to Original. Reconnect it.",
    );
    expect(signAndSendTransaction).not.toHaveBeenCalled();
  });

  it("asks for mainnet whichever way the wallet signs", async () => {
    expect(SOLANA_MAINNET).toBe("solana:mainnet");
    const a = account("Addr");
    const signAndSendTransaction = vi.fn(async () => [{ signature: new Uint8Array([1]) }]);
    await sendSolanaTransaction(
      wallet("Sends", {
        accounts: [a],
        features: { "solana:signAndSendTransaction": { signAndSendTransaction } },
      }),
      "Addr",
      tx,
      never,
    );
    expect(signAndSendTransaction).toHaveBeenCalledWith({
      account: a,
      transaction: tx,
      chain: "solana:mainnet",
      options: { commitment: "confirmed" },
    });

    const signTransaction = vi.fn(async () => [{ signedTransaction: new Uint8Array([9]) }]);
    const send = vi.fn(async () => "sig");
    await sendSolanaTransaction(
      wallet("Signs", {
        accounts: [a],
        features: { "solana:signTransaction": { signTransaction } },
      }),
      "Addr",
      tx,
      send,
    );
    expect(signTransaction).toHaveBeenCalledWith({
      account: a,
      transaction: tx,
      chain: "solana:mainnet",
    });
    expect(send).toHaveBeenCalledWith(new Uint8Array([9]));
  });

  it("lets a wallet that declines in its own window fail the call, and sends nothing", async () => {
    const declined = new Error("User rejected the request.");
    const send = vi.fn();
    const w = wallet("Phantom", {
      accounts: [account("Addr")],
      features: {
        "solana:signTransaction": { signTransaction: vi.fn().mockRejectedValue(declined) },
      },
    });
    await expect(sendSolanaTransaction(w, "Addr", tx, send)).rejects.toBe(declined);
    expect(send).not.toHaveBeenCalled();
  });

  it("prefers a wallet that sends for itself over broadcasting", async () => {
    const send = vi.fn();
    const w = wallet("Both", {
      accounts: [account("Addr")],
      features: {
        "solana:signAndSendTransaction": {
          signAndSendTransaction: async () => [{ signature: new Uint8Array([0, 0, 1]) }],
        },
        "solana:signTransaction": { signTransaction: vi.fn() },
      },
    });
    // base58 of [0, 0, 1]: two leading zeros are two "1"s, then 1 is "2".
    expect(await sendSolanaTransaction(w, "Addr", tx, send)).toBe("112");
    expect(send).not.toHaveBeenCalled();
  });

  it("says when a wallet returns nothing", async () => {
    const empty = wallet("Empty", {
      accounts: [account("Addr")],
      features: { "solana:signAndSendTransaction": { signAndSendTransaction: async () => [] } },
    });
    await expect(sendSolanaTransaction(empty, "Addr", tx, never)).rejects.toThrow(
      "Empty did not return a signature.",
    );
    const emptySign = wallet("EmptySign", {
      accounts: [account("Addr")],
      features: { "solana:signTransaction": { signTransaction: async () => [] } },
    });
    await expect(sendSolanaTransaction(emptySign, "Addr", tx, never)).rejects.toThrow(
      "EmptySign did not return the signed transaction.",
    );
  });
});

describe("what a wallet can do, as the adapter sees it", () => {
  it("canSignSolana is true for either signing feature, false for neither", () => {
    expect(canSignSolana({ features: { "solana:signTransaction": {} } } as never)).toBe(true);
    expect(canSignSolana({ features: { "solana:signAndSendTransaction": {} } } as never)).toBe(
      true,
    );
    expect(canSignSolana({ features: { "standard:connect": {} } } as never)).toBe(false);
  });

  it("isSolanaWallet needs the connect feature itself, not just a Solana chain", () => {
    expect(isSolanaWallet({ chains: ["solana:mainnet"], features: {} } as never)).toBe(false);
    expect(
      isSolanaWallet({
        chains: ["solana:mainnet"],
        features: { "standard:connect": undefined },
      } as never),
    ).toBe(true);
  });
});
