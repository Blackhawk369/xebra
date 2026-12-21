"use client";

import {
  type DeepLink,
  EVM_CHAINS,
  type EvmChainId,
  evmDestinationsFrom,
  evmSendsToStellar,
  evmSendsToSui,
  evmSources,
  hasDeepLink,
  isEvmChainId,
  isHyperliquidDestination,
  parseDeepLink,
  stellarDestinations,
} from "@xebra/sdk/core";
import dynamic from "next/dynamic";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type WalletSeen, sourceForWallet } from "../../lib/auto-pick";
import { env, isCctpRailConfigured } from "../../lib/env";
import { recallHyperliquidTransfer } from "../../lib/hyperliquid/client";
import { nextPollDelay } from "../../lib/poll-backoff";
import {
  hasRememberedSuiTransfer,
  isAptosDestination,
  recallAptosTransfer,
  recallSolanaTransfer,
  recallSuiEvm,
} from "../../lib/recall-transfers";
import type { Ends, RouteMap } from "../../lib/route-map";
import { useSourceBalances } from "../../lib/source-balances";
import { SiteFooter } from "../site/site-footer";
import { TopBar } from "../site/top-bar";
import { GlassCard } from "../ui/glass-card";
import { Notice } from "../ui/notice";
import { useWallets } from "../wallet/wallet-provider";
import type { AptosSource } from "./aptos-bridge-form";
import type { HyperliquidSourceConfig } from "./hyperliquid-bridge-form";
import { MyTransfers } from "./my-transfers";
import { ReceiverEcho, useSavedReceiver } from "./send-receiver";
import { SendTiles } from "./send-tiles";
import type { SolanaSourceConfig } from "./solana-bridge-form";

/** Fixed-height card placeholder while a chain's send form chunk loads, preventing layout jump. */
function FormPlaceholder() {
  return (
    <div
      className="flex min-h-[460px] flex-col gap-4 px-5 py-6 sm:px-6"
      aria-busy="true"
      aria-label="Loading send form"
    >
      <div className="h-14 w-full animate-pulse rounded-2xl bg-field" />
      <div className="h-24 w-full animate-pulse rounded-2xl bg-field" />
      <div className="h-16 w-full animate-pulse rounded-2xl bg-field" />
      <div className="mt-auto h-13 w-full animate-pulse rounded-full bg-field" />
    </div>
  );
}

const StellarBridgeForm = dynamic<
  NonNullable<Parameters<typeof import("./stellar-bridge-form").StellarBridgeForm>[0]>
>(() => import("./stellar-bridge-form").then((m) => ({ default: m.StellarBridgeForm })), {
  loading: () => <FormPlaceholder />,
});
const EvmBridgeForm = dynamic<
  NonNullable<Parameters<typeof import("./evm-bridge-form").EvmBridgeForm>[0]>
>(() => import("./evm-bridge-form").then((m) => ({ default: m.EvmBridgeForm })), {
  loading: () => <FormPlaceholder />,
});
const SolanaBridgeForm = dynamic<
  NonNullable<Parameters<typeof import("./solana-bridge-form").SolanaBridgeForm>[0]>
>(() => import("./solana-bridge-form").then((m) => ({ default: m.SolanaBridgeForm })), {
  loading: () => <FormPlaceholder />,
});
const AptosBridgeForm = dynamic<
  NonNullable<Parameters<typeof import("./aptos-bridge-form").AptosBridgeForm>[0]>
>(() => import("./aptos-bridge-form").then((m) => ({ default: m.AptosBridgeForm })), {
  loading: () => <FormPlaceholder />,
});
const HyperliquidBridgeForm = dynamic<
  NonNullable<Parameters<typeof import("./hyperliquid-bridge-form").HyperliquidBridgeForm>[0]>
>(() => import("./hyperliquid-bridge-form").then((m) => ({ default: m.HyperliquidBridgeForm })), {
  loading: () => <FormPlaceholder />,
});
const SuiTransfer = dynamic<
  NonNullable<Parameters<typeof import("../../app/sui/sui-client").SuiTransfer>[0]>
>(() => import("../../app/sui/sui-client").then((m) => ({ default: m.SuiTransfer })), {
  loading: () => <FormPlaceholder />,
});

/**
 * The bridge screen: the hero, the one plate that moves money, and what stands behind it.
 *
 * The plate's contents are a form per kind of source chain (`components/bridge/*-bridge-form`).
 * This file is the frame around them, which is the part that does not change with the route.
 * `app/page.tsx` renders it and passes the server-rendered sections below the plate as children.
 *
 * A link can preselect and prefill the route (`/?from=stellar&to=base&amount=25`, as the route pages use). It is read
 * from `window.location` after mounting rather than through `useSearchParams`, which would turn the
 * whole page into client-only rendering and leave crawlers an empty shell.
 */
/**
 * Where a transfer can start: Stellar, through the wrapper; Sui, Solana or Aptos, when the server
 * switches them on; or an EVM chain, straight to Circle.
 */
type SourceId = "stellar" | "sui" | "solana" | "aptos" | "hyperliquid" | EvmChainId;

/** What `/api/sui-stellar/config` says about the Sui source: absent until it answers, and when it is off. */
interface SuiSource {
  relayer: boolean;
  maxUsdc: string | null;
  /** EVM chains Sui also sends to. */
  evm: EvmChainId[];
  /** Sui also sends to Solana. */
  solana: boolean;
}

const SUI_DIGEST = /^[1-9A-HJ-NP-Za-km-z]{32,64}$/;

function recallSuiDigest(): string | null {
  try {
    if (typeof window === "undefined") return null;
    const fromUrl = new URLSearchParams(window.location.search).get("tx")?.trim() ?? "";
    if (fromUrl && SUI_DIGEST.test(fromUrl)) return fromUrl;
    const stellarDigest = window.localStorage.getItem("xebra.sui-stellar.digest");
    if (stellarDigest && SUI_DIGEST.test(stellarDigest)) return stellarDigest;
    const evm = recallSuiEvm();
    if (evm?.digest && SUI_DIGEST.test(evm.digest)) return evm.digest;
    return null;
  } catch {
    return null;
  }
}

const aptosClaimHref = (tx: string) => `/claim?tx=${encodeURIComponent(tx)}&src=9`;
const suiClaimHref = (tx: string) => `/claim?tx=${encodeURIComponent(tx)}&src=8`;
const solanaClaimHref = (tx: string) => `/claim?tx=${encodeURIComponent(tx)}&src=5`;

function FailedConfigNotice({
  chain,
  tx,
  claimHref,
}: {
  chain: string;
  tx: string;
  claimHref: string;
}) {
  return (
    <Notice tone="info" title="Your transfer is still on its way">
      <p>
        We can&rsquo;t reach Xebra right now, so the {chain} form is hidden. Your transfer was sent:{" "}
        <span className="break-all font-mono text-xs text-bone/70">{tx}</span>
      </p>
      <p className="mt-2">
        Track or finish it here:{" "}
        <a href={claimHref} className="underline underline-offset-2 hover:text-bone">
          Open the claim page
        </a>
      </p>
    </Notice>
  );
}

export function HomeClient({ children }: { children?: React.ReactNode }) {
  const { connections, stellarKit: kit, open: openWallets } = useWallets();
  // Whether From was set by the person (a tile pick), a link, or a transfer this page resumed. Until
  // then a wallet that connects sets it to its own chain (`sourceForWallet`); after, never.
  const fromChosen = useRef(false);

  // Aptos, like Sui, is switched on by a server setting and asked for after mounting. Until it
  // answers, or when it is off, the screen is exactly what it was.
  const [aptos, setAptos] = useState<AptosSource | null>(null);
  const [aptosFailed, setAptosFailed] = useState(false);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let failures = 0;

    const load = async () => {
      try {
        const r = await fetch("/api/aptos/config", { cache: "no-store" });
        if (!r.ok) {
          throw new Error(`HTTP ${r.status}`);
        }
        const c: {
          enabled?: boolean;
          destinations?: unknown;
          maxUsdc?: string | null;
          relayer?: boolean;
        } | null = await r.json();

        if (!live || !c?.enabled) return;
        const destinations = Array.isArray(c.destinations)
          ? c.destinations.filter(isAptosDestination)
          : [];
        if (destinations.length === 0) return;
        setAptos({ destinations, maxUsdc: c.maxUsdc ?? null, relayer: c.relayer === true });
        setAptosFailed(false);
        failures = 0;
        // A transfer this browser was following comes back on screen.
        if (recallAptosTransfer() && !parseDeepLink(window.location.search).from) {
          fromChosen.current = true;
          setFrom("aptos");
        }
      } catch {
        if (!live) return;
        if (recallAptosTransfer()) {
          setAptosFailed(true);
          if (!parseDeepLink(window.location.search).from) {
            fromChosen.current = true;
            setFrom("aptos");
          }
          failures += 1;
          if (timer) clearTimeout(timer);
          timer = setTimeout(load, nextPollDelay(failures - 1));
        }
      }
    };

    void load();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, []);

  // Stellar always; an EVM chain only once this build lets it send. With none on, there is one
  // source, no picker, and the screen is exactly the Stellar one.
  // Sui is switched on by a server setting, so it is asked for after mounting. Until it answers, or
  // when it is off, the screen is exactly what it was.
  const [sui, setSui] = useState<SuiSource | null>(null);
  const [suiFailed, setSuiFailed] = useState(false);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let failures = 0;

    const load = async () => {
      try {
        const r = await fetch("/api/sui-stellar/config", { cache: "no-store" });
        if (!r.ok) {
          throw new Error(`HTTP ${r.status}`);
        }
        const c: {
          enabled?: boolean;
          relayer?: boolean;
          maxUsdc?: string | null;
          evm?: unknown;
          solana?: unknown;
        } | null = await r.json();

        if (!live || !c?.enabled) return;
        setSui({
          relayer: c.relayer === true,
          maxUsdc: c.maxUsdc ?? null,
          // Only names this build knows: a newer server cannot make the page render a chain it lacks.
          evm: Array.isArray(c.evm)
            ? c.evm.filter((id): id is EvmChainId => typeof id === "string" && isEvmChainId(id))
            : [],
          solana: c.solana === true,
        });
        setSuiFailed(false);
        failures = 0;
        // A transfer this browser was following comes back on screen, as it does on /sui.
        if (hasRememberedSuiTransfer() && !parseDeepLink(window.location.search).from) {
          fromChosen.current = true;
          setFrom("sui");
        }
      } catch {
        if (!live) return;
        if (hasRememberedSuiTransfer()) {
          setSuiFailed(true);
          if (!parseDeepLink(window.location.search).from) {
            fromChosen.current = true;
            setFrom("sui");
          }
          failures += 1;
          if (timer) clearTimeout(timer);
          timer = setTimeout(load, nextPollDelay(failures - 1));
        }
      }
    };

    void load();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, []);

  // Solana is switched on by `SOLANA_SENDS_TO`, asked for the same way as Sui.
  const [solana, setSolana] = useState<SolanaSourceConfig | null>(null);
  const [solanaFailed, setSolanaFailed] = useState(false);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let failures = 0;

    const load = async () => {
      try {
        const r = await fetch("/api/solana-source/config", { cache: "no-store" });
        if (!r.ok) {
          throw new Error(`HTTP ${r.status}`);
        }
        const c: {
          enabled?: boolean;
          evm?: unknown;
          stellar?: boolean;
          relayer?: boolean;
          maxUsdc?: string | null;
          stellarMinUsdc?: string;
        } | null = await r.json();

        if (!live || !c?.enabled) return;
        // Only names this build knows: a newer server cannot make the page render a chain it lacks.
        const evm = Array.isArray(c.evm)
          ? c.evm.filter((id): id is EvmChainId => typeof id === "string" && isEvmChainId(id))
          : [];
        if (evm.length === 0 && c.stellar !== true) return;
        setSolana({
          evm,
          stellar: c.stellar === true,
          relayer: c.relayer === true,
          maxUsdc: c.maxUsdc ?? null,
          stellarMinUsdc: c.stellarMinUsdc ?? "1",
        });
        setSolanaFailed(false);
        failures = 0;
        // A transfer this browser was following comes back on screen.
        if (recallSolanaTransfer() && !parseDeepLink(window.location.search).from) {
          fromChosen.current = true;
          setFrom("solana");
        }
      } catch {
        if (!live) return;
        if (recallSolanaTransfer()) {
          setSolanaFailed(true);
          if (!parseDeepLink(window.location.search).from) {
            fromChosen.current = true;
            setFrom("solana");
          }
          failures += 1;
          if (timer) clearTimeout(timer);
          timer = setTimeout(load, nextPollDelay(failures - 1));
        }
      }
    };

    void load();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, []);
  // Hyperliquid, behind `NEXT_PUBLIC_HYPERLIQUID_SOURCE` (off by default) and the server's say-so:
  // the server knows whether Xebra's fee address there is set. Switched on without it, the source
  // is shown as unavailable with the reason, never as a free route.
  const [hyperliquid, setHyperliquid] = useState<HyperliquidSourceConfig | null>(null);
  useEffect(() => {
    if (!env.hyperliquidSource) return;
    let live = true;
    (async () => {
      try {
        const r = await fetch("/api/hyperliquid/config", { cache: "no-store" });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const c = (await r.json()) as {
          enabled?: boolean;
          available?: boolean;
          reason?: string;
          destinations?: unknown;
          maxUsdc?: string | null;
        } | null;
        if (!live || !c?.enabled) return;
        // Only names this build knows: a newer server cannot make the page render a chain it lacks.
        const destinations = Array.isArray(c.destinations)
          ? c.destinations.filter(
              (id): id is HyperliquidSourceConfig["destinations"][number] =>
                typeof id === "string" && isHyperliquidDestination(id),
            )
          : [];
        setHyperliquid({
          available: c.available === true && destinations.length > 0,
          reason: typeof c.reason === "string" ? c.reason : null,
          destinations,
          maxUsdc: c.maxUsdc ?? null,
        });
        if (recallHyperliquidTransfer() && !parseDeepLink(window.location.search).from) {
          fromChosen.current = true;
          setFrom("hyperliquid");
        }
      } catch {
        // Unreachable config: the source stays hidden. A withdrawal already sent is carried by
        // Hyperliquid and Circle whatever this page shows.
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  // The top bar's wallet modal: a Sui tab too once Sui is a source here.
  const connect = useCallback(
    () =>
      openWallets([
        "stellar",
        "solana",
        "evm",
        ...(sui ? (["sui"] as const) : []),
        ...(aptos ? (["aptos"] as const) : []),
      ]),
    [openWallets, sui, aptos],
  );

  const aptosTransfer = aptosFailed ? recallAptosTransfer() : null;
  const suiDigest = suiFailed ? recallSuiDigest() : null;
  const solanaTransfer = solanaFailed ? recallSolanaTransfer() : null;

  const sources = useMemo<SourceId[]>(
    () => [
      "stellar",
      ...(sui || (suiFailed && suiDigest) ? (["sui"] as const) : []),
      ...(solana || (solanaFailed && solanaTransfer) ? (["solana"] as const) : []),
      ...(aptos || (aptosFailed && aptosTransfer) ? (["aptos"] as const) : []),
      ...(hyperliquid ? (["hyperliquid"] as const) : []),
      ...evmSources(env.evmRoutes),
    ],
    [
      sui,
      suiFailed,
      suiDigest,
      solana,
      solanaFailed,
      solanaTransfer,
      aptos,
      aptosFailed,
      aptosTransfer,
      hyperliquid,
    ],
  );
  const manyRoutes = sources.length > 1;
  const [from, setFrom] = useState<SourceId>("stellar");
  // A transfer being signed, or a receipt on show, belongs to the source it started from.
  // Changing the source then would throw away the only place its hash is displayed.
  const [busy, setBusy] = useState(false);
  // What a link asked to have filled in (`packages/sdk/src/core/deep-link.ts`). Read once after mount, because the
  // server render cannot know the query. Prefill only: the person still reviews and signs.
  const [link, setLink] = useState<DeepLink | null>(null);
  // Set once the link has had its say. A source switched on by the server (Solana) joins `sources`
  // late, so this waits for it; after that, or after the person picks a source, a config that
  // answers later must not move them back.
  const linkSettled = useRef(false);
  useEffect(() => {
    if (linkSettled.current) return;
    const parsed = parseDeepLink(window.location.search);
    if (!hasDeepLink(parsed)) return;
    // The first object is kept: `sources` can be rebuilt on every render, and a new one would loop.
    setLink((current) => current ?? parsed);
    if (parsed.from && !sources.includes(parsed.from)) return;
    linkSettled.current = true;
    fromChosen.current = true;
    if (parsed.from) setFrom(parsed.from);
  }, [sources]);
  // A link speaks for the source it named (Stellar when it named none).
  const prefill = link && (link.from ?? "stellar") === from ? link : null;

  // Every route this deployment offers: source -> where it sends. Built from the same config the
  // forms read, so the From and To lists never offer what a form would refuse. A form that knows
  // better (the Stellar one reads which chains its contract has committed) reports its live list,
  // which replaces the configured one.
  const [liveOptions, setLiveOptions] = useState<Record<string, readonly string[]>>({});
  const reportOptions = useCallback((source: string, ids: readonly string[]) => {
    setLiveOptions((cur) => {
      const was = cur[source];
      if (was && was.length === ids.length && was.every((v, i) => v === ids[i])) return cur;
      return { ...cur, [source]: [...ids] };
    });
  }, []);
  const routeMap = useMemo<RouteMap>(() => {
    const m: Record<string, readonly string[]> = {
      stellar: [
        ...stellarDestinations({
          arcEnabled: env.arcEnabled,
          sendsTo: env.stellarSendsTo,
          committed: null,
          sui: false,
        }).map((d) => d.id),
        ...env.stellarSendsTo,
        ...(env.stellarToSui ? ["sui"] : []),
      ].filter((v, i, a) => a.indexOf(v) === i),
    };
    if (sui) m.sui = ["stellar", ...sui.evm, ...(sui.solana ? ["solana"] : [])];
    if (solana) m.solana = [...(solana.stellar ? ["stellar"] : []), ...solana.evm];
    if (aptos) m.aptos = [...aptos.destinations];
    if (hyperliquid) m.hyperliquid = [...hyperliquid.destinations];
    for (const id of evmSources(env.evmRoutes)) {
      m[id] = [
        ...evmDestinationsFrom(id, env.evmRoutes),
        ...(evmSendsToStellar(id, env.evmRoutes) ? ["stellar"] : []),
        ...(evmSendsToSui(id, env.evmRoutes) ? ["sui"] : []),
      ];
    }
    for (const [source, ids] of Object.entries(liveOptions)) if (m[source]) m[source] = ids;
    return m;
  }, [sui, solana, aptos, hyperliquid, liveOptions]);

  // Where the money goes. The form for `from` owns the real value (a saved transfer or a link can
  // set it); it reports it here, and the To tile sends picks back down.
  const [to, setTo] = useState<string>(() => routeMap.stellar?.[0] ?? "solana");
  const ends: Ends = { from, to };
  const onEnds = (next: Ends) => {
    linkSettled.current = true;
    if (next.from !== from) {
      fromChosen.current = true;
      setFrom(next.from as SourceId);
      setLink(null);
    }
    setTo(next.to);
  };
  const formRoute = {
    to,
    onToChange: setTo,
    onOptions: (ids: readonly string[]) => reportOptions(from, ids),
  };

  // The receiver the form has on screen, for the lede: "Kofi's Stellar wallet needs…".
  const [receiver, setReceiver] = useState<{ to: string; address: string } | null>(null);
  const echoed = receiver && receiver.to === ends.to ? receiver : null;
  const who = useSavedReceiver(echoed?.to ?? "", echoed?.address ?? "").name;
  const whose = who ? `${who}'s` : "their";
  const senders = useMemo(
    () => Object.values(connections).flatMap((c) => (c ? [c.address] : [])),
    [connections],
  );

  // From follows the wallet that connects, as a default: Freighter means Stellar, Phantom Solana,
  // an EVM wallet the network it is on. Only before the person has picked a From, only when one
  // wallet is new (several restored at once say nothing about which to use), and only to a source
  // this page has on. An EVM wallet counts once its network is known.
  const seenWallets = useRef<Set<string>>(new Set());
  useEffect(() => {
    const fresh: WalletSeen[] = [];
    for (const c of Object.values(connections)) {
      if (!c || seenWallets.current.has(c.family)) continue;
      if (c.family === "evm" && c.chainId === undefined) continue;
      seenWallets.current.add(c.family);
      fresh.push({ family: c.family, chainId: c.chainId });
    }
    for (const f of seenWallets.current) {
      if (!connections[f as keyof typeof connections]) seenWallets.current.delete(f);
    }
    if (fromChosen.current || busy || fresh.length !== 1) return;
    const [wallet] = fresh;
    const next = wallet ? sourceForWallet(wallet, sources) : null;
    if (next && next !== from) setFrom(next as SourceId);
  }, [connections, sources, busy, from]);

  const sourceBalances = useSourceBalances(sources, connections, busy);

  const sourcePicker = (
    <div className="mb-6">
      <SendTiles
        map={routeMap}
        ends={ends}
        onChange={onEnds}
        {...(sourceBalances ? { balances: sourceBalances } : {})}
        disabled={busy}
      />
    </div>
  );

  return (
    <>
      <TopBar
        connections={connections}
        walletReady={Boolean(kit)}
        network={env.network}
        onConnect={connect}
      />

      <main id="content" className="mx-auto w-full max-w-xl px-3 pb-10 pt-[18px]">
        <header>
          <h1 className="px-2 text-[1.5rem] font-semibold leading-[1.12] tracking-[-0.03em] text-ink [text-wrap:balance] md:text-[2rem]">
            Send dollars to a friend
          </h1>
          <p className="px-2 pt-1 text-sm text-ink2 [text-wrap:pretty] md:text-[0.9375rem]">
            {ends.to === "stellar"
              ? `${who ? whose : "Their"} Stellar wallet needs to have USDC added.`
              : `Plain USDC arrives in ${whose} wallet.`}
          </p>
        </header>

        {from === "stellar" && !isCctpRailConfigured && (
          <div className="mt-10">
            <Notice tone="alarm" title="Bridging is not available yet">
              The bridge contract is not configured for this deployment, so no transfer can be
              started. Nothing has been sent.
            </Notice>
          </div>
        )}

        <div className="mt-[14px]">
          <ReceiverEcho.Provider value={setReceiver}>
            <GlassCard id="bridge" labelledBy="bridge-heading" className="scroll-mt-24">
              {/* Only when the link filled something in: a route alone (`?from=…&to=…`, as the
                  route pages link) has nothing to check. */}
              {prefill && (prefill.amount || prefill.recipient) && (
                <Notice tone="info" title="Filled in from a link" className="mb-6">
                  Check the amount and the recipient address before you sign. Nothing is sent until
                  you approve it in your wallet.
                </Notice>
              )}
              {aptosFailed && aptosTransfer && from !== "aptos" && (
                <div className="mb-6">
                  <FailedConfigNotice
                    chain="Aptos"
                    tx={aptosTransfer.tx}
                    claimHref={aptosClaimHref(aptosTransfer.tx)}
                  />
                </div>
              )}
              {suiFailed && suiDigest && from !== "sui" && (
                <div className="mb-6">
                  <FailedConfigNotice
                    chain="Sui"
                    tx={suiDigest}
                    claimHref={suiClaimHref(suiDigest)}
                  />
                </div>
              )}
              {solanaFailed && solanaTransfer && from !== "solana" && (
                <div className="mb-6">
                  <FailedConfigNotice
                    chain="Solana"
                    tx={solanaTransfer.tx}
                    claimHref={solanaClaimHref(solanaTransfer.tx)}
                  />
                </div>
              )}
              {from === "stellar" ? (
                <StellarBridgeForm
                  {...formRoute}
                  sourcePicker={sourcePicker}
                  onBusyChange={setBusy}
                  prefill={prefill}
                />
              ) : from === "sui" && sui ? (
                <SuiTransfer
                  {...formRoute}
                  embedded
                  maxUsdc={sui.maxUsdc}
                  relayerEnabled={sui.relayer}
                  evmDestinations={sui.evm}
                  solana={sui.solana}
                  sourcePicker={sourcePicker}
                  onBusyChange={setBusy}
                />
              ) : from === "sui" ? (
                suiFailed && suiDigest ? (
                  <div className="px-5 py-6 sm:px-6">
                    {sourcePicker}
                    <FailedConfigNotice
                      chain="Sui"
                      tx={suiDigest}
                      claimHref={suiClaimHref(suiDigest)}
                    />
                  </div>
                ) : null
              ) : from === "solana" && solana ? (
                <SolanaBridgeForm
                  {...formRoute}
                  config={solana}
                  sourcePicker={sourcePicker}
                  onBusyChange={setBusy}
                  prefill={prefill}
                />
              ) : from === "solana" ? (
                solanaFailed && solanaTransfer ? (
                  <div className="px-5 py-6 sm:px-6">
                    {sourcePicker}
                    <FailedConfigNotice
                      chain="Solana"
                      tx={solanaTransfer.tx}
                      claimHref={solanaClaimHref(solanaTransfer.tx)}
                    />
                  </div>
                ) : null
              ) : from === "hyperliquid" ? (
                hyperliquid ? (
                  <HyperliquidBridgeForm
                    {...formRoute}
                    config={hyperliquid}
                    sourcePicker={sourcePicker}
                    onBusyChange={setBusy}
                  />
                ) : null
              ) : from === "aptos" && aptos ? (
                <AptosBridgeForm
                  {...formRoute}
                  source={aptos}
                  sourcePicker={sourcePicker}
                  onBusyChange={setBusy}
                />
              ) : from === "aptos" ? (
                aptosFailed && aptosTransfer ? (
                  <div className="px-5 py-6 sm:px-6">
                    {sourcePicker}
                    <FailedConfigNotice
                      chain="Aptos"
                      tx={aptosTransfer.tx}
                      claimHref={aptosClaimHref(aptosTransfer.tx)}
                    />
                  </div>
                ) : null
              ) : (
                // Keyed by source: a different chain is a different transfer, and nothing typed for
                // one (least of all a receipt) should survive into another.
                <EvmBridgeForm
                  {...formRoute}
                  key={from}
                  source={EVM_CHAINS[from]}
                  routes={env.evmRoutes}
                  sourcePicker={sourcePicker}
                  onBusyChange={setBusy}
                  prefill={prefill}
                />
              )}
            </GlassCard>
          </ReceiverEcho.Provider>
        </div>

        <div className="xs">
          <MyTransfers senders={senders} onConnect={connect} />
        </div>

        {children}
      </main>

      <SiteFooter
        wrapperContractId={env.cctpWrapperContractId}
        {...(manyRoutes ? { contractLabel: "Stellar contract" } : {})}
      />
    </>
  );
}
