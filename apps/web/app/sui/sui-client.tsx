"use client";

import {
  type EvmChainId,
  STELLAR_CCTP_DOMAIN,
  XEBRA_FLAT_FEE,
  flatFeeFor,
  formatUsdc6,
} from "@xebra/sdk/core";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import { CHAIN_NAMES } from "../../components/bridge/chain-glyph";
import { CHECK_DONE, CHECK_PENDING, CHECK_STEP } from "../../components/bridge/progress-words";
import {
  AddressField,
  AmountField,
  CoinLogo,
  DonePass,
  MovingScreen,
  ReviewScreen,
  SendBody,
  SendCta,
  TheyGet,
  today,
} from "../../components/bridge/send-ui";
import {
  StellarReceiveLine,
  useStellarReceiveCheck,
} from "../../components/bridge/stellar-receive-check";
import { Button } from "../../components/ui/button";
import { GlassCard } from "../../components/ui/glass-card";
import { Notice } from "../../components/ui/notice";
import { useWallets } from "../../components/wallet/wallet-provider";
import { takeCarriedAddress } from "../../lib/address-family";
import { reportError } from "../../lib/format-error";
import { unitsToInput } from "../../lib/max-amount";
import { noteArrived, noteSent } from "../../lib/my-transfers";
import {
  STELLAR_RECIPIENT_INVALID,
  STELLAR_RECIPIENT_PLACEHOLDER,
  readStellarRecipient,
  stellarRecipientHint,
} from "../../lib/stellar-recipient";
import {
  findBurnAfterFailure,
  isDeclined,
  lastSuiBurn,
  sendFailureMessage,
} from "../../lib/sui-send-check";
import { claimOnStellar } from "../../lib/sui-stellar/claim-client";
import { firstTo, useRouteSync } from "../../lib/use-route-sync";
import { useUsdcBalance } from "../../lib/use-usdc-balance";
import { signAndExecuteSui } from "../../lib/wallets/sui";
import {
  RecoveredNotice,
  type SentFigures,
  type SuiDestination,
  SuiDestinationPicker,
  SuiForwarded,
  recallSuiEvm,
} from "./sui-evm";

/**
 * Sui to Stellar: connect a Sui wallet, burn USDC, and watch it arrive.
 *
 * The server builds the burn and the wallet signs it, so no key ever leaves the wallet. After the
 * burn, Circle attests it and the relayer completes the mint on Stellar. The digest is kept in
 * this browser (and can be put in the address as `?tx=`) so closing the tab does not lose track of
 * a transfer that is still on its way.
 */

const STORAGE_KEY = "xebra.sui-stellar.digest";
const POLL_MS = 4000;
const DIGEST = /^[1-9A-HJ-NP-Za-km-z]{32,64}$/;
/** Stellar's CCTP domain: the only burn this form follows itself. */
const STELLAR_DOMAIN = 27;

export type Delivery =
  | { kind: "idle" }
  | { kind: "completing" }
  | { kind: "done"; hash: string | null }
  | { kind: "stuck"; message: string };

export type Attest = "unknown" | "pending" | "complete";

function remember(digest: string | null) {
  try {
    if (digest) window.localStorage.setItem(STORAGE_KEY, digest);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Private mode or blocked storage: the transfer still works, it just cannot be resumed.
  }
}

function recall(): string | null {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    return v && DIGEST.test(v) ? v : null;
  } catch {
    return null;
  }
}

/** Whether a Sui transfer is in the address (`?tx=`) or was being followed in this browser. */
export function hasRememberedSuiTransfer(): boolean {
  const fromUrl = new URLSearchParams(window.location.search).get("tx")?.trim() ?? "";
  return DIGEST.test(fromUrl) || recall() !== null || recallSuiEvm() !== null;
}

const short = (s: string) => `${s.slice(0, 6)}...${s.slice(-4)}`;

function parseAmount(input: string): bigint | null {
  const m = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(input.trim());
  if (!m) return null;
  const v = BigInt(m[1] ?? "0") * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0") || "0");
  return v > 0n ? v : null;
}

type Problem = { text: string; declined: boolean };

function problem(label: string, err: unknown): Problem {
  const text = reportError(label, err);
  return { text, declined: isDeclined(text) };
}

/** The standalone `/sui` page: a heading around the same transfer the bridge screen embeds. */
export function SuiClient({
  maxUsdc,
  relayerEnabled,
  evmDestinations = [],
  solana = false,
}: {
  maxUsdc: string | null;
  relayerEnabled: boolean;
  evmDestinations?: EvmChainId[];
  /** Sui also sends to Solana (`SUI_SENDS_TO_SOLANA`). */
  solana?: boolean;
}) {
  const others = [...evmDestinations, ...(solana ? (["solana"] as const) : [])];
  const where =
    others.length === 0
      ? "Stellar"
      : others.length <= 2
        ? `Stellar or ${others.map((id) => CHAIN_NAMES[id]).join(" or ")}`
        : "Stellar or the chain you choose";
  return (
    <main
      id="content"
      className="mx-auto flex w-full max-w-lg flex-col gap-6 px-4 py-14 sm:px-5 sm:py-20"
    >
      <header className="px-1">
        <h1 className="text-2xl font-semibold tracking-tight text-bone [text-wrap:balance]">
          {others.length === 0 ? "Send USDC from Sui to Stellar" : "Send USDC from Sui"}
        </h1>
        <p className="mt-3 text-[0.8125rem] leading-relaxed text-bone/50">
          Burn native USDC on Sui with Circle&rsquo;s CCTP and it is minted on {where} to the
          address you choose. No wrapped tokens, and Xebra never holds your funds.
        </p>
      </header>

      <Notice tone="info" title="Pilot on mainnet" className="[main:has(.xs-screen)_&]:hidden">
        Real USDC{maxUsdc !== null ? `, up to ${maxUsdc} per transfer` : ""}. Check the recipient
        address twice: the mint goes only to the address you enter, and a burn cannot be undone.
      </Notice>

      <SuiTransfer
        maxUsdc={maxUsdc}
        relayerEnabled={relayerEnabled}
        evmDestinations={evmDestinations}
        solana={solana}
      />
    </main>
  );
}

/**
 * The whole transfer: connect a Sui wallet, burn, watch Circle attest it, and see the mint land on
 * Stellar. Used standalone on `/sui` and, with `embedded`, inside the plate on the bridge screen,
 * where the plate is the card and `sourcePicker` is the "Send from" row.
 */
export function SuiTransfer({
  maxUsdc,
  relayerEnabled,
  evmDestinations = [],
  solana = false,
  embedded = false,
  sourcePicker,
  onBusyChange,
  to: routeTo,
  onToChange,
  onOptions,
}: {
  /** The To tile's pick on the send screen; the form's own picker is hidden while it is given. */
  to?: string;
  onToChange?: (id: string) => void;
  onOptions?: (ids: readonly string[]) => void;
  maxUsdc: string | null;
  relayerEnabled: boolean;
  /** EVM chains the server lets Sui send to, delivered by Circle's Forwarding Service. */
  evmDestinations?: EvmChainId[];
  /** Sui also sends to Solana, delivered the same way. */
  solana?: boolean;
  embedded?: boolean;
  sourcePicker?: React.ReactNode;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [amount, setAmount] = useState("");
  const [recipient, setRecipient] = useState("");
  const [step, setStep] = useState<"idle" | "preparing" | "signing" | "checking">("idle");
  const [error, setError] = useState<Problem | null>(null);
  const [reviewing, setReviewing] = useState(false);
  // The wallet reported an error, but the burn was on Sui anyway.
  const [recovered, setRecovered] = useState(false);
  const [to, setTo] = useState<SuiDestination>(() =>
    firstTo<SuiDestination>(
      routeTo,
      ["stellar", ...evmDestinations, ...(solana ? (["solana"] as const) : [])],
      "stellar",
    ),
  );
  const forwardedKey = [...evmDestinations, ...(solana ? ["solana"] : [])].join(",");

  const [digest, setDigest] = useState<string | null>(null);
  const [attest, setAttest] = useState<Attest>("unknown");
  const [delivery, setDelivery] = useState<Delivery>({ kind: "idle" });

  // The Sui wallet is the one connected in the wallet modal, the same connection the top bar shows.
  // Finishing the mint yourself needs a Stellar wallet that can pay the fee.
  const {
    connections,
    stellarKit,
    sui: signer,
    open: openWallets,
    disconnect: disconnectWallet,
  } = useWallets();
  const wallet = signer?.wallet ?? null;
  const account = signer?.account ?? null;
  const stellarAddress = connections.stellar?.address ?? null;
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [recipientSeen, setRecipientSeen] = useState<string | null>(null);

  // Changing the source chain on the bridge screen is blocked while a transfer is on screen.
  // On an EVM destination `SuiToEvm` reports instead.
  useEffect(() => {
    if (to !== "stellar") return;
    onBusyChange?.(step !== "idle" || (digest !== null && delivery.kind !== "done"));
  }, [onBusyChange, to, step, digest, delivery.kind]);

  // A transfer already under way: from the address bar, else from this browser.
  useEffect(() => {
    // Read from the address after mounting rather than through `useSearchParams`, which would make
    // the bridge screen this is embedded in client-rendered only.
    const fromUrl = new URLSearchParams(window.location.search).get("tx")?.trim() ?? "";
    if (DIGEST.test(fromUrl)) {
      setDigest(fromUrl);
      return;
    }
    // A transfer to an EVM chain or Solana is followed by `SuiForwarded`, which reads its own record.
    const forwarded = recallSuiEvm();
    if (forwarded && forwardedKey.split(",").includes(forwarded.chain)) {
      setTo(forwarded.chain);
      return;
    }
    const start = recall();
    if (start) setDigest(start);
  }, [forwardedKey]);

  // Xebra's flat fee comes out of the amount, in the burn's own transaction: send more than it.
  const amountOk =
    /^\d{1,12}(\.\d{1,6})?$/.test(amount.trim()) &&
    Number(amount) > Number(formatUsdc6(XEBRA_FLAT_FEE.deliver));
  const recipientOk = readStellarRecipient(recipient) !== null;
  // The connected wallet's USDC on Sui. Null: not read, so no line shows.
  const balance = useUsdcBalance("sui", account?.address ?? null, digest !== null);
  const overBalance = amountOk && balance !== null && (parseAmount(amount) ?? 0n) > balance;
  // Can the Stellar account hold USDC? Asked when the address is whole, before any signing.
  const receive = useStellarReceiveCheck(
    recipient,
    to === "stellar",
    amountOk ? Number(amount) : undefined,
  );
  const canSend =
    Boolean(wallet && account) &&
    amountOk &&
    !overBalance &&
    recipientOk &&
    !receive.blocks &&
    step === "idle";

  async function send() {
    if (!wallet || !account) return;
    setError(null);
    setRecovered(false);
    setStep("preparing");
    // The newest burn before this one, read alongside the build, to recognise this one after an error.
    const before = lastSuiBurn(account.address);
    let signing = false;
    try {
      const res = await fetch("/api/sui-stellar/build", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sender: account.address,
          amount: amount.trim(),
          recipient: recipient.trim(),
        }),
      });
      const body = (await res.json()) as { transaction?: string; error?: string };
      if (!res.ok || !body.transaction) {
        setError({ text: body.error ?? "Could not prepare the transfer.", declined: false });
        return;
      }
      await before;
      setStep("signing");
      signing = true;
      const tx = await signAndExecuteSui(wallet, account, body.transaction);
      follow(tx);
    } catch (err) {
      const p = problem("sui burn failed", err);
      if (!signing) {
        setError(p);
        return;
      }
      // Nothing is said until Sui has been checked: the wallet may have sent it before failing.
      setStep("checking");
      const check = await findBurnAfterFailure(account.address, await before, {
        // A decline is checked twice, not once: some wallets report one after sending anyway.
        ...(p.declined ? { delaysMs: [0, 3000] } : {}),
      });
      if (check.kind === "found" && check.burn.destinationDomain === STELLAR_DOMAIN) {
        setRecovered(true);
        follow(check.burn.digest);
        return;
      }
      const outcome = check.kind === "none" ? "none" : "unknown";
      setError(
        p.declined && outcome === "none"
          ? p
          : { text: sendFailureMessage(p.text, outcome), declined: false },
      );
    } finally {
      setStep("idle");
    }
  }

  function follow(tx: string) {
    remember(tx);
    if (account) {
      noteSent({
        tx,
        from: "sui",
        to: "stellar",
        sender: account.address,
        receiver: recipient.trim(),
        amount: gets,
        at: Date.now(),
        href: `/claim?tx=${encodeURIComponent(tx)}&src=8`,
      });
    }
    setAttest("unknown");
    setDelivery({ kind: "idle" });
    setDigest(tx);
  }

  // Follow a burn: ask Circle until it attests, then ask the relayer to finish the mint.
  // The loop restarts only when the transfer settles, not on every delivery change: restarting on
  // "completing" dropped the relayer's answer and posted the mint a second time.
  const completing = useRef(false);
  const settled = delivery.kind === "done" || delivery.kind === "stuck";
  useEffect(() => {
    if (!digest || settled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    async function tick() {
      try {
        const s = await fetch(`/api/sui-stellar/status?digest=${digest}`, { cache: "no-store" });
        const body = (await s.json()) as {
          state?: Attest;
          delivered?: boolean;
          recipient?: string;
        };
        const state: Attest = body.state ?? "unknown";
        if (cancelled) return;
        setAttest(state);
        if (body.recipient) setRecipientSeen(body.recipient);

        // Already minted, by the relayer, by hand, or from another browser: nothing left to do.
        if (state === "complete" && body.delivered) {
          setDelivery({ kind: "done", hash: null });
          remember(null);
          if (digest) noteArrived(digest);
          return;
        }

        if (state === "complete" && relayerEnabled && !completing.current) {
          completing.current = true;
          setDelivery({ kind: "completing" });
          const c = await fetch("/api/sui-stellar/complete", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ digest }),
          });
          const result = (await c.json()) as {
            status?: string;
            hash?: string;
            reason?: string;
          };
          completing.current = false;
          if (cancelled) return;
          if (result.status === "delivered") {
            setDelivery({ kind: "done", hash: null });
            remember(null);
            if (digest) noteArrived(digest);
            return;
          }
          if (result.status === "submitted" && result.hash) {
            setDelivery({ kind: "done", hash: result.hash });
            remember(null);
            if (digest) noteArrived(digest);
            return;
          }
          if (result.status === "refused" || result.status === "failed") {
            setDelivery({
              kind: "stuck",
              message: result.reason ?? "The mint could not be completed.",
            });
            return;
          }
          setDelivery({ kind: "idle" });
        }
      } catch {
        completing.current = false;
        // A dropped request is not a failed transfer; the next tick asks again.
      }
      if (!cancelled) timer = setTimeout(tick, POLL_MS);
    }

    void tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [digest, settled, relayerEnabled]);

  function startOver() {
    remember(null);
    completing.current = false;
    setReviewing(false);
    setDigest(null);
    setAttest("unknown");
    setDelivery({ kind: "idle" });
    setError(null);
    setClaimError(null);
    setRecipientSeen(null);
    setRecovered(false);
  }

  async function claim() {
    if (!digest || !stellarKit || !stellarAddress) return;
    setClaimError(null);
    setClaiming(true);
    try {
      const r = await claimOnStellar(stellarKit, stellarAddress, digest);
      setDelivery({ kind: "done", hash: r.delivered ? null : r.hash });
      remember(null);
      noteArrived(digest);
    } catch (err) {
      setClaimError(reportError("sui claim on stellar failed", err));
    } finally {
      setClaiming(false);
    }
  }

  const units = amountOk ? parseAmount(amount) : null;
  const xebraFee = units !== null ? flatFeeFor(STELLAR_CCTP_DOMAIN, units) : null;
  const gets =
    units !== null && xebraFee !== null
      ? formatUsdc6(units > xebraFee ? units - xebraFee : 0n)
      : null;

  const progress = digest ? (
    <Progress
      digest={digest}
      attest={attest}
      delivery={delivery}
      relayerEnabled={relayerEnabled}
      recipient={recipientSeen}
      address={recipient.trim()}
      figures={{
        got: gets,
        paid: units !== null ? formatUsdc6(units) : null,
        fees: xebraFee !== null ? formatUsdc6(xebraFee) : null,
      }}
      stellarAddress={stellarAddress}
      claiming={claiming}
      claimError={claimError}
      onClaim={claim}
      onConnectStellar={() => openWallets(["stellar"])}
      onRetry={() => setDelivery({ kind: "idle" })}
      onReset={startOver}
      notices={recovered ? <RecoveredNotice className="mt-3" /> : null}
    />
  ) : null;

  const burnLabel =
    step === "preparing"
      ? "Preparing"
      : step === "signing"
        ? "Confirm in your wallet"
        : step === "checking"
          ? "Checking Sui"
          : `Pay ${units !== null ? formatUsdc6(units) : amount.trim()} USDC`;

  // Standalone, nothing else on the page shows the Sui wallet, so it is named here once connected.
  const walletSection = embedded ? null : (
    <WalletSection
      address={account?.address ?? null}
      walletName={wallet?.name ?? null}
      onDisconnect={() => void disconnectWallet("sui")}
    />
  );

  const destinations: SuiDestination[] = [
    "stellar",
    ...evmDestinations,
    ...(solana ? (["solana"] as const) : []),
  ];
  useRouteSync<SuiDestination>({
    to: routeTo,
    current: to,
    options: destinations,
    locked: step !== "idle" || digest !== null,
    apply: (d) => {
      setError(null);
      // An address that asked for Stellar ("Switch to …") arrives with it.
      if (d === "stellar") {
        const carried = takeCarriedAddress(d);
        if (carried) setRecipient(carried);
      }
      setTo(d);
    },
    onToChange,
    onOptions,
  });
  const picker =
    routeTo === undefined && destinations.length > 1 ? (
      <SuiDestinationPicker
        value={to}
        options={destinations}
        onChange={(d) => {
          setError(null);
          setReviewing(false);
          setTo(d);
        }}
        disabled={step !== "idle"}
      />
    ) : null;

  const head = (
    <>
      {sourcePicker}
      {walletSection}
      {picker}
    </>
  );

  const recipientBad = recipient.trim() !== "" && !recipientOk;
  const problemNotice = error && <ProblemNotice problem={error} />;

  const form = reviewing ? (
    <ReviewScreen
      from="sui"
      to="stellar"
      address={recipient.trim()}
      rows={
        units !== null && xebraFee !== null
          ? [
              {
                label: "You pay",
                value: (
                  <>
                    <CoinLogo /> {formatUsdc6(units)} USDC
                  </>
                ),
              },
              { label: "Xebra fee", value: `− ${formatUsdc6(xebraFee)} USDC` },
              { label: "Delivery fee", value: "None into Stellar" },
            ]
          : []
      }
      receive={{ amount: gets }}
      after={[
        { label: "Network fee", value: "A little SUI, in your wallet", wrap: true },
        {
          label: "On Stellar",
          value: relayerEnabled
            ? "Xebra finishes it for them"
            : "You finish it from a Stellar wallet, for a few hundredths of an XLM",
          wrap: true,
        },
      ]}
      result={{
        tone: "info",
        title: "Ready to send",
        text: relayerEnabled
          ? "It is checked, then Xebra finishes it on Stellar."
          : "It is checked, then you finish it on Stellar.",
      }}
      payLabel={burnLabel}
      onPay={send}
      onBack={() => setReviewing(false)}
      busy={step !== "idle"}
      payDisabled={!canSend}
    >
      {problemNotice}
    </ReviewScreen>
  ) : (
    <>
      {head}

      <AmountField
        id="sui-amount"
        hint={maxUsdc !== null ? `Up to ${maxUsdc} USDC per transfer.` : undefined}
        value={amount}
        onChange={(v) => {
          setAmount(v);
          setError(null);
        }}
        error={
          amount.trim() === ""
            ? undefined
            : overBalance && balance !== null
              ? balance === 0n
                ? "You have no USDC on Sui."
                : `You have ${formatUsdc6(balance)} USDC. Send that or less.`
              : amountOk
                ? undefined
                : /^\d{1,12}(\.\d{1,6})?$/.test(amount.trim())
                  ? `Send more than Xebra's ${formatUsdc6(XEBRA_FLAT_FEE.deliver)} USDC fee.`
                  : "Enter an amount of USDC, up to 6 decimals."
        }
        balance={
          balance !== null
            ? { text: formatUsdc6(balance), onMax: () => setAmount(unitsToInput(balance, 6)) }
            : undefined
        }
      />

      <AddressField
        id="sui-recipient"
        label="Their Stellar address"
        value={recipient}
        onChange={(v) => {
          setRecipient(v);
          setError(null);
        }}
        placeholder={STELLAR_RECIPIENT_PLACEHOLDER}
        disabled={step !== "idle"}
        receiver={{
          to: "stellar",
          from: "sui",
          options: destinations,
          error: recipientBad ? STELLAR_RECIPIENT_INVALID : null,
          ok: recipientOk && !receive.blocks,
          onSwitch: onToChange,
        }}
      >
        {!recipientBad && readStellarRecipient(recipient)?.muxed && (
          <p className="hint">{stellarRecipientHint(recipient)}</p>
        )}
        <StellarReceiveLine check={receive.check} />
      </AddressField>

      <TheyGet value={gets} pending="—" htmlFor="sui-amount" />

      {problemNotice}

      <SendCta
        disabled={Boolean(wallet && account) && !canSend}
        onClick={wallet && account ? () => setReviewing(true) : () => openWallets(["sui"])}
      >
        {wallet && account ? "Continue" : "Connect wallet to continue"}
      </SendCta>
    </>
  );

  const body =
    to === "stellar" ? null : (
      <SuiForwarded
        to={to}
        signer={signer}
        maxUsdc={maxUsdc}
        head={head}
        options={destinations}
        onSwitch={onToChange}
        {...(onBusyChange ? { onBusyChange } : {})}
      />
    );

  if (embedded) {
    return (
      <>
        <h2 id="bridge-heading" className="sr-only">
          Bridge USDC from Sui to {CHAIN_NAMES[to]}
        </h2>
        <SendBody>{body ?? progress ?? form}</SendBody>
      </>
    );
  }

  return (
    // `bridge`, as on the send screen: while Review, On the way or Done shows, its own plate stands in
    // for this card (app/send-ui.css).
    <GlassCard id="bridge" labelledBy="sui-form-title" spotlight={false}>
      <h2 id="sui-form-title" className="sr-only">
        Transfer details
      </h2>
      <SendBody>{body ?? progress ?? form}</SendBody>
    </GlassCard>
  );
}

function ProblemNotice({ problem }: { problem: Problem }) {
  if (problem.declined) {
    return (
      <Notice tone="info" title="Wallet request cancelled">
        The wallet reported: {problem.text} If you did not cancel it yourself, the wallet window may
        have been blocked or closed. Allow pop-ups for this site, then try again.
      </Notice>
    );
  }
  return (
    <Notice tone="alarm" title="Could not send">
      {problem.text}
    </Notice>
  );
}

/**
 * The Sui wallet, as the wallet modal connected it, on the standalone page where no top bar shows
 * it. Connecting is the send button's job; this only names the wallet and lets it go.
 */
function WalletSection({
  address,
  walletName,
  onDisconnect,
}: {
  address: string | null;
  walletName: string | null;
  onDisconnect: () => void;
}) {
  if (!address) return null;
  return (
    <div className="field flex items-center justify-between gap-3">
      <p className="hint !mt-0">
        Sui wallet: {walletName} <span className="font-mono">{short(address)}</span>
      </p>
      <button type="button" className="sm" onClick={onDisconnect}>
        Disconnect
      </button>
    </div>
  );
}

/**
 * A burn into Stellar on its way: burned, attested, minted, then the boarding pass. Shared with
 * transfers that start on Solana (`components/bridge/solana-bridge-form.tsx`) and Aptos
 * (`components/bridge/aptos-bridge-form.tsx`), which name their own chain and explorer.
 */
export function Progress({
  digest,
  from = "sui",
  sourceName = "Sui",
  burnUrl,
  attest,
  delivery,
  relayerEnabled,
  recipient,
  address,
  figures,
  stellarAddress,
  claiming,
  claimError,
  onClaim,
  onConnectStellar,
  onRetry,
  onReset,
  notices,
}: {
  digest: string;
  /** The source chain's id, for its logo. */
  from?: string;
  sourceName?: string;
  /** Where the burn is shown; Suivision for a Sui digest when omitted. */
  burnUrl?: string;
  attest: Attest;
  delivery: Delivery;
  relayerEnabled: boolean;
  /** The recipient Circle's message names, once the status says. */
  recipient: string | null;
  /** The address typed for this transfer, when this tab still knows it. */
  address?: string | undefined;
  /** What the done screen shows, when this tab still knows it. */
  figures?: SentFigures | undefined;
  stellarAddress: string | null;
  claiming: boolean;
  claimError: string | null;
  onClaim: () => void;
  onConnectStellar: () => void;
  onRetry: () => void;
  onReset: () => void;
  /** Notices from the form (the status service is unreachable, the wallet erred but it went). */
  notices?: React.ReactNode;
}) {
  const attested = attest === "complete";
  const done = delivery.kind === "done";
  // The relayer finishes the mint by itself. Without one, or when it gave up, the person who sent
  // it can finish it from their own Stellar wallet and pay the fee.
  const canClaim = attested && !done && (!relayerEnabled || delivery.kind === "stuck");
  const burnLink = (
    <a
      href={burnUrl ?? `https://suivision.xyz/txblock/${digest}`}
      target="_blank"
      rel="noreferrer"
      className="underline underline-offset-2"
    >
      {sourceName} transaction {short(digest)}
    </a>
  );

  if (done) {
    return (
      <DonePass
        from={from}
        to="stellar"
        address={recipient ?? address ?? ""}
        got={{ amount: figures?.got ?? "—" }}
        paid={figures?.paid ? `${figures.paid} USDC` : "—"}
        fees={figures?.fees ? `${figures.fees} USDC` : "—"}
        date={today()}
        onAgain={onReset}
        share={{
          text: `USDC sent from ${sourceName} to Stellar with Xebra.`,
          url: burnUrl ?? `https://suivision.xyz/txblock/${digest}`,
        }}
        details={[
          burnLink,
          ...(delivery.hash
            ? [
                <a
                  key="mint"
                  href={`https://stellar.expert/explorer/public/tx/${delivery.hash}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Stellar transaction {short(delivery.hash)}
                </a>,
              ]
            : []),
        ]}
      />
    );
  }

  const nowLine =
    delivery.kind === "stuck"
      ? "The last step on Stellar did not go through"
      : canClaim
        ? "Ready for you to claim on Stellar"
        : delivery.kind === "completing"
          ? "Xebra is finishing it on Stellar"
          : attested
            ? `${CHECK_DONE}. Finishing it on Stellar`
            : CHECK_PENDING;

  return (
    <MovingScreen
      lede={
        relayerEnabled
          ? "It is checked, then Xebra finishes it on Stellar. Nothing for you to do."
          : "It is checked, then you finish it from any Stellar wallet."
      }
      steps={["You approve", `Leaves ${sourceName}`, CHECK_STEP, "They get it"]}
      done={attested ? 3 : 2}
      nowLine={nowLine}
      stuck="Your USDC is not lost. Circle's check is public, so the last step can still be done from any Stellar wallet, here on this page."
    >
      {notices}

      {delivery.kind === "stuck" && (
        <Notice tone="alarm" title="The mint did not complete" className="mt-3">
          {delivery.message} Your USDC is not lost. Circle&rsquo;s attestation is public, so the
          mint can still be completed, and the same transfer can be tried again.
          <div className="mt-3">
            <Button variant="secondary" size="sm" onClick={onRetry}>
              Try again
            </Button>
          </div>
        </Notice>
      )}

      {canClaim && (
        <Notice tone="info" title="Claim it on Stellar" className="mt-3">
          Circle has attested the burn, so the USDC is ready to mint
          {recipient ? ` to ${short(recipient)}` : ""}. Finish it from your own Stellar wallet: you
          sign once and pay the network fee, a few hundredths of an XLM. Any Stellar wallet will do,
          it does not have to be the recipient&rsquo;s.
          {claimError && <p className="mt-3 text-bone/70">{claimError}</p>}
          <div className="mt-3">
            {stellarAddress ? (
              <Button variant="primary" size="sm" disabled={claiming} onClick={onClaim}>
                {claiming ? "Confirm in your wallet" : "Claim on Stellar"}
              </Button>
            ) : (
              <Button variant="secondary" size="sm" onClick={onConnectStellar}>
                Connect a Stellar wallet
              </Button>
            )}
          </div>
        </Notice>
      )}

      <p className="hint">
        {burnLink}
        {recipient ? (
          <>
            {" "}
            to <span className="font-mono">{short(recipient)}</span>
          </>
        ) : null}
      </p>
      <p className="hint">
        Safe to close this tab. Come back to this page on the same browser and it picks up where it
        left off.
      </p>
      <div className="mt-3">
        <Button variant="quiet" size="sm" onClick={onReset}>
          Start over
        </Button>
      </div>
    </MovingScreen>
  );
}
