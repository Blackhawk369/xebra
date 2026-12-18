import type { StellarWalletsKit } from "@creit.tech/stellar-wallets-kit";
import { describe, expect, it } from "vitest";
import {
  STELLAR_MAINNET_PASSPHRASE,
  VERIFIED_STELLAR_WALLETS,
  assertStellarNetwork,
  checkStellarNetwork,
  connectStellar,
  keepDetected,
  stellarEntries,
} from "./stellar";
import type { WalletEntry } from "./types";

const TESTNET = "Test SDF Network ; September 2015";
const FUTURENET = "Test SDF Future Network ; October 2022";
const G1 = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const G2 = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";

const entry = (id: string, name = id, installed = true): WalletEntry => ({
  key: `stellar:${id}`,
  family: "stellar",
  name,
  icon: null,
  installed,
});

/** A kit that answers from `over`, and records the order it was used in. */
function kitOf(over: Record<string, unknown> = {}) {
  const log: string[] = [];
  const kit = {
    setWallet: (id: string) => log.push(`setWallet:${id}`),
    getAddress: async () => {
      log.push("getAddress");
      return { address: G1 };
    },
    getNetwork: async () => {
      log.push("getNetwork");
      return { network: "PUBLIC", networkPassphrase: STELLAR_MAINNET_PASSPHRASE };
    },
    getSupportedWallets: async () => [],
    ...over,
  } as unknown as StellarWalletsKit;
  return { kit, log };
}

describe("connectStellar", () => {
  it("picks the wallet, reads its address, and checks its network, in that order", async () => {
    const { kit, log } = kitOf();
    const c = await connectStellar(kit, entry("freighter", "Freighter"));
    expect(c).toEqual({
      family: "stellar",
      walletKey: "stellar:freighter",
      walletName: "Freighter",
      address: G1,
    });
    expect(log).toEqual(["setWallet:freighter", "getAddress", "getNetwork"]);
  });

  it("selects the wallet by the id inside its key", async () => {
    const { kit, log } = kitOf();
    await connectStellar(kit, entry("lobstr", "LOBSTR"));
    expect(log[0]).toBe("setWallet:lobstr");
  });

  describe("when the wallet is on the wrong network", () => {
    it("refuses with the sentence that says what to do", async () => {
      const { kit } = kitOf({
        getNetwork: async () => ({ network: "TESTNET", networkPassphrase: TESTNET }),
      });
      const err = await connectStellar(kit, entry("freighter", "Freighter")).catch((e) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err.message).toBe("Your wallet is on Testnet. Switch it to Mainnet, then try again.");
    });

    it("does not call a wallet on another test network, or any other, mainnet", async () => {
      const { kit } = kitOf({ getNetwork: async () => ({ networkPassphrase: FUTURENET }) });
      await expect(connectStellar(kit, entry("freighter", "Freighter"))).rejects.toThrow(
        /Switch it to Mainnet/,
      );
    });

    it("lets a wallet that cannot say which network it is on connect", async () => {
      for (const getNetwork of [
        async () => ({}),
        async () => ({ network: "PUBLIC" }),
        async () => ({ networkPassphrase: "" }),
        async () => undefined,
        async () => {
          throw new Error("getNetwork is not supported");
        },
      ]) {
        const { kit } = kitOf({ getNetwork });
        expect((await connectStellar(kit, entry("lobstr", "LOBSTR"))).address).toBe(G1);
      }
      const { kit } = kitOf({ getNetwork: undefined });
      expect((await connectStellar(kit, entry("lobstr", "LOBSTR"))).address).toBe(G1);
    });
  });

  describe("when the wallet is not there or the person says no", () => {
    it.each([
      "Freighter is not connected",
      "The Freighter extension is not available",
      "Freighter is NOT INSTALLED",
    ])("says what to check, naming the wallet, for %j", async (message) => {
      const { kit } = kitOf({
        getAddress: async () => {
          throw new Error(message);
        },
      });
      await expect(connectStellar(kit, entry("freighter", "Freighter"))).rejects.toThrow(
        "Freighter did not respond. Check that the extension is installed, unlocked, and allowed on this site, then try again.",
      );
    });

    it("names LOBSTR when it is LOBSTR that does not answer", async () => {
      const { kit } = kitOf({
        getAddress: async () => {
          throw new Error("LOBSTR is not connected");
        },
      });
      await expect(connectStellar(kit, entry("lobstr", "LOBSTR"))).rejects.toThrow(
        /^LOBSTR did not respond\./,
      );
    });

    it("passes a person's refusal through unchanged", async () => {
      const refusal = new Error("The user rejected this request.");
      const { kit } = kitOf({
        getAddress: async () => {
          throw refusal;
        },
      });
      await expect(connectStellar(kit, entry("freighter", "Freighter"))).rejects.toBe(refusal);
    });

    it("reads a refusal that is a plain object, and passes it through as it came", async () => {
      const refusal = { code: -4, message: "User declined access" };
      const { kit } = kitOf({
        getAddress: async () => {
          throw refusal;
        },
      });
      await expect(connectStellar(kit, entry("freighter", "Freighter"))).rejects.toBe(refusal);
    });

    it("still recognises a wallet that is not there when it reports that as a plain object", async () => {
      const { kit } = kitOf({
        getAddress: async () => {
          throw { message: "Freighter is not connected" };
        },
      });
      await expect(connectStellar(kit, entry("freighter", "Freighter"))).rejects.toThrow(
        /Freighter did not respond/,
      );
    });

    it("does not look at the network once the wallet has refused to give an address", async () => {
      const { kit, log } = kitOf({
        getAddress: async () => {
          log.push("getAddress");
          throw new Error("User declined");
        },
      });
      await expect(connectStellar(kit, entry("freighter", "Freighter"))).rejects.toThrow(
        "User declined",
      );
      expect(log).not.toContain("getNetwork");
    });
  });

  describe("when the person switches account or wallet", () => {
    it("reads the address afresh each time", async () => {
      let address = G1;
      const { kit } = kitOf({ getAddress: async () => ({ address }) });
      expect((await connectStellar(kit, entry("freighter", "Freighter"))).address).toBe(G1);
      address = G2;
      expect((await connectStellar(kit, entry("freighter", "Freighter"))).address).toBe(G2);
    });

    it("selects the other wallet when asked to connect to it", async () => {
      const { kit, log } = kitOf();
      await connectStellar(kit, entry("freighter", "Freighter"));
      await connectStellar(kit, entry("lobstr", "LOBSTR"));
      expect(log.filter((l) => l.startsWith("setWallet"))).toEqual([
        "setWallet:freighter",
        "setWallet:lobstr",
      ]);
    });

    it("notices that the new account's network is wrong even though the old one was fine", async () => {
      let passphrase = STELLAR_MAINNET_PASSPHRASE;
      const { kit } = kitOf({ getNetwork: async () => ({ networkPassphrase: passphrase }) });
      await expect(connectStellar(kit, entry("freighter", "Freighter"))).resolves.toBeDefined();
      passphrase = TESTNET;
      await expect(connectStellar(kit, entry("freighter", "Freighter"))).rejects.toThrow(
        /Switch it to Mainnet/,
      );
    });
  });
});

describe("checkStellarNetwork", () => {
  const on = (networkPassphrase: string | undefined) => ({
    getNetwork: async () => (networkPassphrase === undefined ? {} : { networkPassphrase }),
  });

  it("defaults to Mainnet", () => {
    expect(STELLAR_MAINNET_PASSPHRASE).toBe("Public Global Stellar Network ; September 2015");
  });

  it("accepts the network that was asked for, whichever it is", async () => {
    await expect(checkStellarNetwork(on(TESTNET), TESTNET)).resolves.toBeUndefined();
    await expect(checkStellarNetwork(on(STELLAR_MAINNET_PASSPHRASE))).resolves.toBeUndefined();
  });

  it("refuses a wallet on a different network than the one asked for", async () => {
    await expect(checkStellarNetwork(on(STELLAR_MAINNET_PASSPHRASE), TESTNET)).rejects.toThrow();
    await expect(checkStellarNetwork(on(TESTNET))).rejects.toThrow();
    await expect(checkStellarNetwork(on(FUTURENET))).rejects.toThrow();
  });

  it("passes a wallet that gives no passphrase, since it cannot be told from one that does not say", async () => {
    await expect(checkStellarNetwork(on(undefined))).resolves.toBeUndefined();
    await expect(checkStellarNetwork(on(""))).resolves.toBeUndefined();
  });

  it("passes a wallet whose network call fails, however it fails", async () => {
    for (const failure of [new Error("boom"), "boom", { code: -1 }, undefined]) {
      const kit = {
        getNetwork: async () => {
          throw failure;
        },
      };
      await expect(checkStellarNetwork(kit), String(failure)).resolves.toBeUndefined();
    }
  });

  it("passes a kit with no way to ask, or no kit", async () => {
    await expect(checkStellarNetwork({})).resolves.toBeUndefined();
    await expect(checkStellarNetwork({ getNetwork: "no" } as never)).resolves.toBeUndefined();
    await expect(checkStellarNetwork(undefined as never)).resolves.toBeUndefined();
  });

  it("is also exported as assertStellarNetwork, for callers that use that name", () => {
    expect(assertStellarNetwork).toBe(checkStellarNetwork);
  });
});

describe("stellarEntries", () => {
  const supported = (list: Array<{ id: string; icon?: unknown }>) =>
    ({
      getSupportedWallets: async () => list,
    }) as unknown as StellarWalletsKit;

  it("lists the verified wallets in order, with where to get each", async () => {
    const out = await stellarEntries(supported([]), async () => true);
    expect(out.map((e) => [e.key, e.name, e.installUrl])).toEqual(
      VERIFIED_STELLAR_WALLETS.map((w) => [`stellar:${w.id}`, w.name, w.installUrl]),
    );
    expect(out.every((e) => e.family === "stellar")).toBe(true);
  });

  it("asks the page's own check about each verified wallet, by id", async () => {
    const asked: string[] = [];
    await stellarEntries(supported([]), async (id) => {
      asked.push(id);
      return true;
    });
    expect(asked.sort()).toEqual(VERIFIED_STELLAR_WALLETS.map((w) => w.id).sort());
  });

  it("calls a wallet installed only when the answer is exactly yes", async () => {
    for (const [answer, installed] of [
      [true, true],
      [false, false],
      [null, false],
      [undefined, false],
    ] as const) {
      const out = await stellarEntries(supported([]), async () => answer as boolean | null);
      expect(
        out.every((e) => e.installed === installed),
        String(answer),
      ).toBe(true);
    }
  });

  it("lists every verified wallet even when the kit cannot say what it supports", async () => {
    const kit = {
      getSupportedWallets: async () => {
        throw new Error("kit is not ready");
      },
    } as unknown as StellarWalletsKit;
    const out = await stellarEntries(kit, async () => true);
    expect(out).toHaveLength(VERIFIED_STELLAR_WALLETS.length);
    expect(out.every((e) => e.icon === null)).toBe(true);
  });

  it("takes an icon only when it is a data: image or https URL", async () => {
    const out = await stellarEntries(
      supported([
        { id: "freighter", icon: "http://x/f.png" },
        { id: "lobstr", icon: "data:image/svg+xml;base64,AA" },
      ]),
      async () => true,
    );
    expect(out.map((e) => e.icon)).toEqual([null, "data:image/svg+xml;base64,AA"]);
    const bad = await stellarEntries(
      supported([
        { id: "freighter", icon: undefined },
        { id: "lobstr", icon: 5 },
      ]),
      async () => true,
    );
    expect(bad.every((e) => e.icon === null)).toBe(true);
  });

  it("does not list a wallet the kit supports but that has not been verified", async () => {
    const out = await stellarEntries(
      supported([{ id: "albedo", icon: "https://x/a.png" }, { id: "freighter" }]),
      async () => true,
    );
    expect(out.map((e) => e.key)).not.toContain("stellar:albedo");
  });
});

describe("the verified wallets", () => {
  it("each have a unique id, a name and an https install link", () => {
    const ids = VERIFIED_STELLAR_WALLETS.map((w) => w.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const w of VERIFIED_STELLAR_WALLETS) {
      expect(w.name.length).toBeGreaterThan(0);
      expect(w.installUrl).toMatch(/^https:\/\//);
    }
  });
});

describe("keepDetected", () => {
  it("keeps a detected wallet detected, and everything else about the new entry", () => {
    const previous = [entry("freighter", "Freighter", true)];
    const next = [
      {
        ...entry("freighter", "Freighter", false),
        icon: "https://x/f.png",
        installUrl: "https://u",
      },
    ];
    expect(keepDetected(previous, next)).toEqual([
      {
        ...entry("freighter", "Freighter", true),
        icon: "https://x/f.png",
        installUrl: "https://u",
      },
    ]);
  });

  it("does not detect a wallet that was never detected", () => {
    expect(
      keepDetected([entry("freighter", "F", false)], [entry("freighter", "F", false)])[0]
        ?.installed,
    ).toBe(false);
    expect(keepDetected([], [entry("freighter", "F", false)])[0]?.installed).toBe(false);
  });

  it("matches by key, so one wallet's detection is not given to another", () => {
    const out = keepDetected([entry("freighter", "F", true)], [entry("lobstr", "L", false)]);
    expect(out[0]?.installed).toBe(false);
  });

  it("follows the new list: a wallet that is gone from it is gone", () => {
    const out = keepDetected(
      [entry("freighter", "F", true), entry("lobstr", "L", true)],
      [entry("lobstr", "L", false)],
    );
    expect(out.map((e) => e.key)).toEqual(["stellar:lobstr"]);
  });

  it("changes neither list", () => {
    const previous = [entry("freighter", "F", true)];
    const next = [entry("freighter", "F", false)];
    keepDetected(previous, next);
    expect(previous[0]?.installed).toBe(true);
    expect(next[0]?.installed).toBe(false);
  });
});
