"use client";

import type { CircleHealth } from "@xebra/cctp-client";
import {
  type EvmChainId,
  type FeePlan,
  checkAddressOn,
  checkSolanaAddress,
  flatFeeFor,
  formatUsdc6,
  isEvmChainId,
  planEvmFee,
} from "@xebra/sdk/core";
import type React from "react";
import { useEffect, useMemo, useState } from "react";
import { CHAIN_NAMES } from "../../components/bridge/chain-glyph";
import { ChainPicker, PickerLabel } from "../../components/bridge/chain-picker";
import { CopyButton, DeliveryStatus } from "../../components/bridge/receipt";
import { UseMyWallet } from "../../components/bridge/recipient-panels";
import { SolanaReceiveLine } from "../../components/bridge/send-receiver";
import {
  AddressField,
  AmountField,
  CoinLogo,
  DonePass,
  MovingScreen,
  type ReviewRow,
  ReviewScreen,
  SendCta,
  TheyGet,
  today,
} from "../../components/bridge/send-ui";
import { Button } from "../../components/ui/button";
import { Notice } from "../../components/ui/notice";
import { type SuiSigner, useWallets } from "../../components/wallet/wallet-provider";
import { takeCarriedAddress } from "../../lib/address-family";
import { type DeliveryView, getDelivery, getRouteHealth } from "../../lib/circle-status";
import { reportError } from "../../lib/format-error";
import { unitsToInput } from "../../lib/max-amount";
import { noteArrived, noteSent } from "../../lib/my-transfers";
import {
  type RouteDestination,
  feeDestination,
  routeDestination,
} from "../../lib/route-destination";
import { type RecipientResolution, resolveRecipient } from "../../lib/solana-recipient";
import { findBurnAfterFailure, lastSuiBurn, sendFailureMessage } from "../../lib/sui-send-check";
import { useUsdcBalance } from "../../lib/use-usdc-balance";
import { signAndExecuteSui } from "../../lib/wallets/sui";

/**
 * Sui to an EVM chain or to Solana: burn on Sui and Circle's Forwarding Service mints on the
 * destination. Unlike Sui to Stellar nothing of ours finishes the transfer, so there is no relayer
 * and no claim on this page; a delivery that fails is claimed at `/claim`, like any other.
 *
 * The fee is Circle's delivery fee only, priced with the same rules as every direct EVM route
 * (`planEvmFee`), and the server prices it again before building the burn.
 *
 * Solana: the person names a wallet, and the burn names its USDC token account. When the account
 * does not exist yet Circle opens it during delivery, for a higher fee with its own ceiling; the
 * page prices that from the lookup, and the server looks it up again before building the burn.
 */

const SUI_DOMAIN = 8;
const STORAGE_KEY = "xebra.sui-evm.transfer";
const DIGEST = /^[1-9A-HJ-NP-Za-km-z]{32,64}$/;
const POLL_MS = 5000;
const HEALTH_MS = 30_000;
/**
 * How long Circle is given to pick up an attested burn before it is called claimable: Iris can show
 * the attestation a moment before it shows the delivery under way (as in `evm-bridge-form.tsx`).
 */
const CLAIM_GRACE_MS = 10 * 60_000;

/** Where Sui sends: Stellar through our relayer, the rest through Circle's Forwarding Service. */
export type SuiForwardedId = EvmChainId | "solana";
export type SuiDestination = "stellar" | SuiForwardedId;

const isForwardedId = (v: string): v is SuiForwardedId => v === "solana" || isEvmChainId(v);

interface Remembered {
  digest: string;
  chain: SuiForwardedId;
  /** When it was burned, for the claim grace. */
  at: number;
}

function remember(t: Remembered | null) {
  try {
    if (t) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(t));
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Private mode or blocked storage: the transfer still works, it just cannot be resumed.
  }
}

/** The Sui transfer to an EVM chain or Solana this browser was following, if any. */
export function recallSuiEvm(): Remembered | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<Remembered>;
    return typeof v.digest === "string" &&
      DIGEST.test(v.digest) &&
      typeof v.chain === "string" &&
      isForwardedId(v.chain)
      ? { digest: v.digest, chain: v.chain, at: typeof v.at === "number" ? v.at : 0 }
      : null;
  } catch {
    return null;
  }
}

/** "Send to": Stellar, or one of the chains the server lets Sui send to through Circle. */
export function SuiDestinationPicker({
  value,
  options,
  onChange,
  disabled,
}: {
  value: SuiDestination;
  options: readonly SuiDestination[];
  onChange: (d: SuiDestination) => void;
  disabled?: boolean;
}) {
  return (
    <div className="field min-w-0">
      <PickerLabel>Send to</PickerLabel>
      <ChainPicker
        legend="Destination chain"
        name="sui-destination"
        options={options.map((id) => ({ id, name: CHAIN_NAMES[id] }))}
        value={value}
        onChange={onChange}
        {...(disabled !== undefined ? { disabled } : {})}
      />
    </div>
  );
}

/** Shown above a transfer the wallet called failed but that Sui shows was sent. */
export function RecoveredNotice({ className }: { className?: string }) {
  return (
    <Notice tone="info" title="Your transfer went through" {...(className ? { className } : {})}>
      Your wallet reported an error, but the burn is on Sui. Do not send it again: it is on its way
      below.
    </Notice>
  );
}

function parseAmount(input: string): bigint | null {
  const m = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(input.trim());
  if (!m) return null;
  const v = BigInt(m[1] ?? "0") * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0") || "0");
  return v > 0n ? v : null;
}

const shortHash = (s: string) => `${s.slice(0, 6)}…${s.slice(-4)}`;

/**
 * The review's cost rows for a route Circle forwards, from the same plan the quote panel used to
 * show: what leaves the wallet, then each fee taken out of it.
 */
export function feeRows(amount: bigint, plan: Extract<FeePlan, { ok: true }>): ReviewRow[] {
  return [
    {
      label: "You pay",
      value: (
        <>
          <CoinLogo /> {formatUsdc6(amount)} USDC
        </>
      ),
    },
    { label: "Delivery fee", value: `− ${formatUsdc6(plan.deliveryFee)} USDC` },
    ...(plan.speedFee > 0n
      ? [{ label: "Fast transfer fee", value: `− ${formatUsdc6(plan.speedFee)} USDC` }]
      : []),
    ...(plan.xebraFee > 0n
      ? [{ label: "Xebra fee", value: `− ${formatUsdc6(plan.xebraFee)} USDC` }]
      : []),
  ];
}

/** What the done screen shows, when the form still knows it: never filled with an example. */
export interface SentFigures {
  got: string | null;
  paid: string | null;
  fees: string | null;
}

const usdcOrDash = (v: string | null | undefined) => (v ? `${v} USDC` : "—");

/**
 * A burn Circle forwards, after it is signed: on its way until Circle has delivered it, then the
 * boarding pass. Shared by the transfers that start on Sui, Solana and Aptos.
 */
export function ForwardedProgress({
  from,
  sourceName,
  tx,
  burnUrl,
  delivery,
  destination,
  claimHref,
  eta,
  address,
  figures,
  saved = true,
  notices,
  onReset,
}: {
  from: string;
  sourceName: string;
  tx: string;
  burnUrl: string;
  /** Circle's answer, with an early "claimable" already shown as forwarding. */
  delivery: DeliveryView | null;
  destination: Pick<RouteDestination, "id" | "name" | "explorerTxUrl" | "claimCost">;
  claimHref: string;
  eta: string;
  /** The address it was sent to, when this tab still knows it. */
  address: string;
  figures?: SentFigures | undefined;
  saved?: boolean | undefined;
  notices?: React.ReactNode;
  onReset: () => void;
}) {
  const known = delivery?.status === "known" ? delivery : null;
  const burnLink = (
    <a href={burnUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">
      {sourceName} transaction {shortHash(tx)}
    </a>
  );

  if (known?.state === "delivered") {
    return (
      <DonePass
        from={from}
        to={destination.id}
        address={address}
        got={{ label: "They got about", amount: figures?.got ?? "—" }}
        paid={usdcOrDash(figures?.paid)}
        fees={usdcOrDash(figures?.fees)}
        date={today()}
        onAgain={onReset}
        share={{
          text: `USDC sent from ${sourceName} to ${destination.name} with Xebra.`,
          url: burnUrl,
        }}
        details={[
          burnLink,
          ...(known.forwardTxHash
            ? [
                <a
                  key="fwd"
                  href={destination.explorerTxUrl(known.forwardTxHash)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {destination.name} transaction {shortHash(known.forwardTxHash)}
                </a>,
              ]
            : []),
        ]}
      />
    );
  }

  const attested = known !== null && known.state !== "waiting";
  const nowLine =
    delivery?.status === "unknown"
      ? "Checking with Circle"
      : known?.state === "forwarding"
        ? `Circle is delivering to ${destination.name}`
        : known?.state === "failed"
          ? `Circle could not deliver it to ${destination.name}`
          : known?.state === "claimable"
            ? `Ready to claim on ${destination.name}`
            : "Waiting for Circle to confirm";

  return (
    <MovingScreen
      lede={`Circle moves it to ${destination.name}. ${eta} Nothing for you to do.`}
      steps={["You approve", `Leaves ${sourceName}`, "Circle confirms", "They get it"]}
      done={attested ? 3 : 2}
      nowLine={nowLine}
      stuck={
        <>
          Your USDC is not lost. Once Circle confirms it, anyone can finish it on the{" "}
          <a href={claimHref}>claim page</a>.
        </>
      }
    >
      {notices}
      {(delivery?.status === "unknown" ||
        known?.state === "failed" ||
        known?.state === "claimable") && (
        <DeliveryStatus
          delivery={delivery}
          txHash={tx}
          destination={destination}
          route={{ claimHref }}
        />
      )}
      <p className="hint">{burnLink}</p>
      {saved ? (
        <p className="hint">
          Safe to close this tab. Come back on the same browser and it picks up where it left off.
        </p>
      ) : (
        <p className="hint">
          This browser could not save your transfer. Keep this hash to find it again:{" "}
          <span className="tabular font-mono">{shortHash(tx)}</span>{" "}
          <CopyButton value={tx} label="transaction hash" />
        </p>
      )}
      <div className="mt-3">
        <Button variant="quiet" size="sm" onClick={onReset}>
          Start over
        </Button>
      </div>
    </MovingScreen>
  );
}

/**
 * The form and, once burned, the receipt. `head` belongs to the Sui transfer around it (the From
 * and To tiles, or the "Send to" picker), so switching destination keeps the connected wallet. The
 * wallet itself is the one connected in the wallet modal (`signer`).
 */
export function SuiForwarded({
  to,
  signer,
  head,
  onBusyChange,
  options,
  onSwitch,
}: {
  to: SuiForwardedId;
  /** Every chain Sui sends to, and how to change to one, for "This looks like a … address". */
  options?: readonly string[] | undefined;
  onSwitch?: ((chain: string) => void) | undefined;
  signer: SuiSigner | null;
  /** The server's per-transfer limit; it refuses a larger burn before anything is signed. */
  maxUsdc: string | null;
  /** Shown above the send screen only. */
  head: React.ReactNode;
  onBusyChange?: (busy: boolean) => void;
}) {
  const chain: RouteDestination = useMemo(() => routeDestination(to), [to]);
  const { connections, open: openWallets } = useWallets();
  const [amount, setAmount] = useState("");
  const [recipient, setRecipient] = useState("");
  // An address that asked for this chain ("Switch to …") arrives with it.
  useEffect(() => {
    const carried = takeCarriedAddress(to);
    if (carried) setRecipient(carried);
  }, [to]);
  // A health reading only counts for the route it was taken for, and on Solana for whether it
  // priced opening the account.
  const [healthState, setHealthState] = useState<{
    key: string;
    value: CircleHealth | null;
  } | null>(null);
  const [step, setStep] = useState<"idle" | "preparing" | "signing" | "checking">("idle");
  const [error, setError] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);
  // The wallet reported an error, but the burn was on Sui anyway.
  const [recovered, setRecovered] = useState(false);
  const [digest, setDigest] = useState<string | null>(null);
  const [sentAt, setSentAt] = useState(0);
  const [delivery, setDelivery] = useState<DeliveryView | null>(null);

  // A transfer to this chain that this browser was following comes back on screen.
  useEffect(() => {
    const r = recallSuiEvm();
    if (r && r.chain === chain.id) {
      setDigest(r.digest);
      setSentAt(r.at);
    }
  }, [chain.id]);

  const delivered = delivery?.status === "known" && delivery.state === "delivered";
  useEffect(() => {
    onBusyChange?.(step !== "idle" || (digest !== null && !delivered));
  }, [onBusyChange, step, digest, delivered]);

  const address = useMemo(
    () => (chain.evm ? checkAddressOn(chain.evm, recipient) : checkSolanaAddress(recipient)),
    [chain, recipient],
  );

  // Solana only. CCTP mints into a USDC token account, not a wallet, so the wallet typed is
  // resolved to its account before anything is priced. A missing account is a price, not a wall.
  const [solanaRecipient, setSolanaRecipient] = useState<RecipientResolution | null>(null);
  const [resolving, setResolving] = useState(false);
  useEffect(() => {
    if (chain.evm || !address.ok) {
      setSolanaRecipient(null);
      setResolving(false);
      return;
    }
    let cancelled = false;
    setResolving(true);
    resolveRecipient(recipient.trim())
      .then((r) => {
        if (!cancelled) setSolanaRecipient(r);
      })
      .catch(() => {
        if (!cancelled) setSolanaRecipient(null);
      })
      .finally(() => {
        if (!cancelled) setResolving(false);
      });
    return () => {
      cancelled = true;
    };
  }, [chain.evm, address.ok, recipient]);
  const opensAccount = !chain.evm && solanaRecipient?.status === "missing";
  // Not knowing is not "it exists": an unverified Solana recipient holds the transfer instead.
  const recipientUnverified =
    !chain.evm &&
    address.ok &&
    (resolving || !solanaRecipient || solanaRecipient.status === "unknown");

  const healthKey = `${chain.cctpDomainId}:${opensAccount}`;
  const health = healthState?.key === healthKey ? healthState.value : null;

  // Circle's quote for Sui to this chain, refreshed while the form is open.
  useEffect(() => {
    if (digest) return;
    let cancelled = false;
    const key = `${chain.cctpDomainId}:${opensAccount}`;
    const load = async () => {
      const h = await getRouteHealth(SUI_DOMAIN, chain.cctpDomainId, opensAccount);
      if (!cancelled) setHealthState({ key, value: h });
    };
    void load();
    const t = setInterval(load, HEALTH_MS);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [chain.cctpDomainId, opensAccount, digest]);

  // Follow the burn until Circle has delivered it (or says it could not).
  useEffect(() => {
    if (!digest) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const d = await getDelivery(digest, SUI_DOMAIN);
      if (cancelled) return;
      setDelivery(d);
      if (d.status === "known" && d.state === "delivered") {
        remember(null);
        noteArrived(digest);
        return;
      }
      timer = setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [digest]);

  const units = parseAmount(amount);
  const tier = health?.tiers.standard ?? null;
  const plan: FeePlan | null = useMemo(
    () =>
      units !== null && tier
        ? planEvmFee({
            amount: units,
            tier,
            destination: feeDestination(chain, opensAccount),
            xebraFee: flatFeeFor(chain.cctpDomainId, units),
          })
        : null,
    [units, tier, chain, opensAccount],
  );
  const routeDown = health?.status === "down" || (health !== null && !tier);
  const quoteError = routeDown
    ? `Circle cannot deliver from Sui to ${chain.name} right now${health?.reasons[0] ? `: ${health.reasons[0]}` : ""}. Nothing has been burned. Try again shortly.`
    : plan && !plan.ok && plan.kind === "cap"
      ? plan.reason
      : null;
  // The connected wallet's USDC on Sui. Null: not read, so no line shows.
  const balance = useUsdcBalance("sui", signer?.account.address ?? null, digest !== null);
  const amountError =
    units !== null && balance !== null && units > balance
      ? balance === 0n
        ? "You have no USDC on Sui."
        : `You have ${formatUsdc6(balance)} USDC. Send that or less.`
      : plan && !plan.ok && plan.kind !== "cap"
        ? plan.reason
        : null;

  const canSend =
    Boolean(signer) &&
    amountError === null &&
    address.ok &&
    !recipientUnverified &&
    plan?.ok === true &&
    !routeDown &&
    step === "idle";

  async function send() {
    if (!signer || !plan?.ok) return;
    setError(null);
    setRecovered(false);
    setStep("preparing");
    const sender = signer.account.address;
    // The newest burn before this one, read alongside the build, to recognise this one after an error.
    const before = lastSuiBurn(sender);
    let signing = false;
    try {
      const res = await fetch("/api/sui-evm/build", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sender: signer.account.address,
          amount: amount.trim(),
          recipient: recipient.trim(),
          chain: chain.id,
          maxFee: plan.maxFee.toString(),
        }),
      });
      const body = (await res.json()) as { transaction?: string; error?: string };
      if (!res.ok || !body.transaction) {
        setError(body.error ?? "Could not prepare the transfer.");
        // A fee that moved is shown again from a fresh quote before anything is signed.
        if (res.status === 409) {
          const value = await getRouteHealth(SUI_DOMAIN, chain.cctpDomainId, opensAccount);
          setHealthState({ key: healthKey, value });
        }
        return;
      }
      await before;
      setStep("signing");
      signing = true;
      const tx = await signAndExecuteSui(signer.wallet, signer.account, body.transaction);
      follow(tx);
    } catch (err) {
      const text = reportError("sui burn to evm failed", err);
      if (!signing) {
        setError(text);
        return;
      }
      // Nothing is said until Sui has been checked: the wallet may have sent it before failing.
      setStep("checking");
      const check = await findBurnAfterFailure(sender, await before);
      if (check.kind === "found" && check.burn.destinationDomain === chain.cctpDomainId) {
        setRecovered(true);
        follow(check.burn.digest);
        return;
      }
      setError(sendFailureMessage(text, check.kind === "none" ? "none" : "unknown"));
    } finally {
      setStep("idle");
    }
  }

  function follow(tx: string) {
    const at = Date.now();
    remember({ digest: tx, chain: chain.id, at });
    if (signer) {
      noteSent({
        tx,
        from: "sui",
        to: chain.id,
        sender: signer.account.address,
        receiver: recipient.trim(),
        amount: plan?.ok ? formatUsdc6(plan.received) : null,
        at,
        href: `/claim?tx=${encodeURIComponent(tx)}&src=${SUI_DOMAIN}`,
      });
    }
    setSentAt(at);
    setDelivery(null);
    setDigest(tx);
  }

  function startOver() {
    setRecovered(false);
    setReviewing(false);
    remember(null);
    setDigest(null);
    setDelivery(null);
    setError(null);
    setAmount("");
  }

  if (digest) {
    const early =
      delivery?.status === "known" &&
      delivery.state === "claimable" &&
      Date.now() - sentAt < CLAIM_GRACE_MS;
    const shown: DeliveryView | null = early
      ? { status: "known", state: "forwarding", forwardTxHash: null, reason: null }
      : delivery;
    return (
      <ForwardedProgress
        from="sui"
        sourceName="Sui"
        tx={digest}
        burnUrl={`https://suivision.xyz/txblock/${digest}`}
        delivery={shown}
        destination={chain}
        claimHref={`/claim?tx=${encodeURIComponent(digest)}&src=${SUI_DOMAIN}`}
        eta="This usually takes a few minutes."
        address={recipient.trim()}
        figures={{
          got: plan?.ok ? formatUsdc6(plan.received) : null,
          paid: plan?.ok && units !== null ? formatUsdc6(units) : null,
          fees: plan?.ok ? formatUsdc6(plan.fee) : null,
        }}
        notices={recovered ? <RecoveredNotice className="mt-3" /> : null}
        onReset={startOver}
      />
    );
  }

  const label =
    step === "preparing"
      ? "Preparing"
      : step === "signing"
        ? "Confirm in your wallet"
        : step === "checking"
          ? "Checking Sui"
          : `Pay ${units !== null ? formatUsdc6(units) : amount.trim()} USDC`;

  const errorNotice = error && (
    <Notice tone="alarm" title="Could not send" className="mt-5">
      {error}
    </Notice>
  );

  if (reviewing) {
    return (
      <ReviewScreen
        from="sui"
        to={chain.id}
        address={recipient.trim()}
        rows={plan?.ok && units !== null ? feeRows(units, plan) : []}
        receive={{ amount: plan?.ok ? formatUsdc6(plan.received) : null }}
        after={[
          { label: "Network fee", value: "A little SUI, in your wallet", wrap: true },
          {
            label: `On ${chain.name}`,
            value: `Circle delivers it. They need no ${chain.evm ? chain.evm.nativeCurrency.symbol : "SOL"}`,
            wrap: true,
          },
          { label: "Arrives in", value: "A few minutes" },
        ]}
        result={
          quoteError
            ? { tone: "no", title: "Could not price this transfer", text: quoteError }
            : plan?.ok
              ? { tone: "info", title: "Ready to send", text: `Circle moves it to ${chain.name}.` }
              : undefined
        }
        payLabel={label}
        onPay={send}
        onBack={() => setReviewing(false)}
        busy={step !== "idle"}
        payDisabled={!canSend}
      >
        {errorNotice}
      </ReviewScreen>
    );
  }

  return (
    <>
      {head}

      <AmountField
        id="sui-evm-amount"
        value={amount}
        onChange={(v) => {
          setAmount(v);
          setError(null);
        }}
        error={
          amount.trim() === ""
            ? undefined
            : units === null
              ? "Enter an amount of USDC, up to 6 decimals."
              : (amountError ?? undefined)
        }
        balance={
          balance !== null
            ? { text: formatUsdc6(balance), onMax: () => setAmount(unitsToInput(balance, 6)) }
            : undefined
        }
      />

      <AddressField
        id="sui-evm-recipient"
        label={`Their ${chain.name} address`}
        value={recipient}
        onChange={(v) => {
          setRecipient(v);
          setError(null);
        }}
        placeholder={chain.evm ? "0x…" : "Their Solana wallet"}
        disabled={step !== "idle"}
        receiver={{
          to: chain.id,
          from: "sui",
          options,
          error: recipient.trim() !== "" && !address.ok ? (address.error ?? null) : null,
          ok: address.ok && !recipientUnverified,
          onSwitch,
        }}
      >
        <UseMyWallet
          family={chain.evm ? "evm" : "solana"}
          connection={chain.evm ? connections.evm : connections.solana}
          disabled={step !== "idle"}
          onUse={setRecipient}
          onConnect={openWallets}
        />
        {!chain.evm && (
          <SolanaReceiveLine resolving={resolving} recipient={solanaRecipient} valid={address.ok} />
        )}
      </AddressField>

      <TheyGet
        value={plan?.ok ? formatUsdc6(plan.received) : null}
        pending={units === null || quoteError || amountError ? "—" : "…"}
        htmlFor="sui-evm-amount"
      />

      {quoteError && (
        <Notice tone="alarm" title="Could not price this transfer" className="mb-5">
          {quoteError}
        </Notice>
      )}
      {errorNotice}

      <SendCta
        disabled={Boolean(signer) && !canSend}
        onClick={signer ? () => setReviewing(true) : () => openWallets(["sui"])}
      >
        {signer ? "Continue" : "Connect wallet to continue"}
      </SendCta>
    </>
  );
}
