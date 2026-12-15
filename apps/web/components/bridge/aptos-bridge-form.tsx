"use client";

import type { CircleHealth } from "@xebra/cctp-client";
import { type AptosTxEnvelope, aptosBurnArgsFromJson } from "@xebra/sdk/build";
import {
  EVM_CHAINS,
  type EvmChainId,
  type FeePlan,
  STELLAR_CCTP_DOMAIN,
  checkAddressOn,
  checkSolanaAddress,
  flatFeeFor,
  formatUsdc6,
  isEvmChainId,
  planEvmFee,
} from "@xebra/sdk/core";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Attest, type Delivery, Progress } from "../../app/sui/sui-client";
import { ForwardedProgress, type SentFigures, feeRows } from "../../app/sui/sui-evm";
import { takeCarriedAddress } from "../../lib/address-family";
import { type DeliveryView, getDelivery, getRouteHealth } from "../../lib/circle-status";
import { reportError } from "../../lib/format-error";
import { unitsToInput } from "../../lib/max-amount";
import { noteArrived, noteSent } from "../../lib/my-transfers";
import {
  BUILD_TIMED_OUT,
  fetchBeforeSigning,
  nextPollDelay,
  shouldShowPollNotice,
} from "../../lib/poll-backoff";
import { feeDestination, routeDestination } from "../../lib/route-destination";
import { type RecipientResolution, resolveRecipient } from "../../lib/solana-recipient";
import {
  STELLAR_RECIPIENT_INVALID,
  STELLAR_RECIPIENT_PLACEHOLDER,
  readStellarRecipient,
  stellarRecipientHint,
} from "../../lib/stellar-recipient";
import { claimOnStellar } from "../../lib/sui-stellar/claim-client";
import { firstTo, useRouteSync } from "../../lib/use-route-sync";
import { useUsdcBalance } from "../../lib/use-usdc-balance";
import { fromClassified } from "../../lib/user-error";
import {
  type ClassifiedError,
  type WalletErrorKind,
  classifyWalletError,
} from "../../lib/wallet-error";
import {
  aptosWalletOnMainnet,
  currentAptosAccount,
  findAptosWallet,
  readAptosSequenceNumber,
  signAndSubmitAptos,
  signAndSubmitAptosCall,
} from "../../lib/wallets/aptos";
import { ErrorNotice } from "../ui/error-notice";
import { Notice } from "../ui/notice";
import { useWallets } from "../wallet/wallet-provider";
import { CHAIN_NAMES } from "./chain-glyph";
import { ChainPicker, PickerLabel } from "./chain-picker";
import { SolanaReceiveLine } from "./send-receiver";
import {
  AddressField,
  AmountField,
  CoinLogo,
  ReviewScreen,
  SendBody,
  SendCta,
  TheyGet,
} from "./send-ui";
import { StellarReceiveLine, useStellarReceiveCheck } from "./stellar-receive-check";

/**
 * A transfer that starts on Aptos: burn native USDC with Circle's CCTP script, signed in the
 * person's own Aptos wallet (connected from the top bar like every other wallet).
 *
 *   - To an EVM chain, Arc or Solana, Circle's Forwarding Service mints on the far side. The fee is
 *     Circle's delivery fee only, priced with the rules of every direct route (`planEvmFee`), and
 *     the server prices it again before building the burn.
 *   - To Stellar nothing forwards: the relayer completes the mint, or the sender claims it from a
 *     Stellar wallet and pays a few hundredths of an XLM. Circle is paid nothing.
 *
 * Xebra's flat fee (0.10 delivered, 0.05 claimed) comes out of the amount entered: the server
 * burns the rest and returns the fee as its own transaction, asked for right after the burn (Circle's
 * Aptos burn is a fixed script). The burn's hash is kept in this browser so closing the tab
 * does not lose a transfer on its way.
 */

const APTOS_DOMAIN = 9;
const STORAGE_KEY = "xebra.aptos.transfer";
const HASH = /^0x[0-9a-f]{64}$/;
const POLL_MS = 4_000;
const HEALTH_MS = 30_000;
/** Iris can show the attestation a moment before it shows the delivery under way. */
const CLAIM_GRACE_MS = 10 * 60_000;

export type AptosDestination = EvmChainId | "solana" | "stellar";

/** What `/api/aptos/config` says, once it says Aptos is on. */
export interface AptosSource {
  destinations: AptosDestination[];
  maxUsdc: string | null;
  relayer: boolean;
}

interface Remembered {
  tx: `0x${string}`;
  to: AptosDestination;
  at: number;
}

export function remember(t: Remembered | null): boolean {
  try {
    if (t) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(t));
    else window.localStorage.removeItem(STORAGE_KEY);
    return true;
  } catch {
    // Private mode or blocked storage: the transfer still works, it just cannot be resumed.
    return false;
  }
}

/** The Aptos transfer this browser was following, if any. */
export function recallAptosTransfer(): Remembered | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<Remembered>;
    if (typeof v.tx !== "string" || !HASH.test(v.tx) || !isDestination(v.to)) return null;
    return { tx: v.tx as `0x${string}`, to: v.to, at: typeof v.at === "number" ? v.at : 0 };
  } catch {
    return null;
  }
}

/** Only names this build knows: a newer server cannot make the page render a chain it lacks. */
export function isDestination(v: unknown): v is AptosDestination {
  return v === "solana" || v === "stellar" || (typeof v === "string" && isEvmChainId(v));
}

const explorer = (tx: string) => `https://explorer.aptoslabs.com/txn/${tx}?network=mainnet`;
const nameOf = (d: AptosDestination) => CHAIN_NAMES[d];

function parseAmount(input: string): bigint | null {
  const m = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(input.trim());
  if (!m) return null;
  const v = BigInt(m[1] ?? "0") * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0") || "0");
  return v > 0n ? v : null;
}

/** A message the form words itself, before the wallet was asked to sign: nothing was sent. */
function notSent(message: string, kind: WalletErrorKind = "unknown"): ClassifiedError {
  return { kind, message, maybeSent: false, raw: message };
}

function withNothingSent(message: string): string {
  if (/nothing was sent/i.test(message)) return message;
  const base = message.trim();
  const sentence = base ? (base.endsWith(".") ? base : `${base}.`) : "";
  return sentence ? `${sentence} Nothing was sent.` : "Nothing was sent.";
}

/**
 * What to say once the wallet had the transaction and threw. A decline stands as it is; anything
 * else is checked against the account's sequence number (null when it could not be read): moved
 * past the burn's means it may have gone out, still at or below it means nothing was sent.
 */
export function afterWalletError(
  classified: ClassifiedError,
  nextSeq: bigint | null,
  sequenceNumber: bigint,
): ClassifiedError {
  if (classified.kind === "declined" || classified.kind === "popup") return classified;
  if (nextSeq === null) return classified;
  if (nextSeq > sequenceNumber) {
    return {
      ...classified,
      message: "This transfer may have been sent. Check your wallet before trying again.",
      maybeSent: true,
    };
  }
  return {
    ...classified,
    message: classified.maybeSent
      ? "The transfer did not go out. Nothing was sent."
      : withNothingSent(classified.message),
    maybeSent: false,
  };
}

export function AptosBridgeForm({
  source,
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
  source: AptosSource;
  sourcePicker?: React.ReactNode;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { connections, stellarKit, open: openWallets } = useWallets();
  const aptos = connections.aptos ?? null;
  const stellarAddress = connections.stellar?.address ?? null;

  const [to, setTo] = useState<AptosDestination>(() =>
    firstTo(routeTo, source.destinations, source.destinations[0] ?? "stellar"),
  );
  const [amount, setAmount] = useState("");
  const [recipient, setRecipient] = useState("");
  const [step, setStep] = useState<"idle" | "preparing" | "signing">("idle");
  const [error, setError] = useState<ClassifiedError | null>(null);
  const [sent, setSent] = useState<Remembered | null>(null);
  const [saved, setSaved] = useState(true);
  const [reviewing, setReviewing] = useState(false);

  // A transfer this browser was following comes back on screen.
  useEffect(() => {
    const r = recallAptosTransfer();
    if (r && source.destinations.includes(r.to)) {
      setTo(r.to);
      setSent(r);
    }
  }, [source.destinations]);

  const toStellar = to === "stellar";
  const evm = to !== "stellar" && to !== "solana" ? EVM_CHAINS[to] : null;
  const units = parseAmount(amount);
  // The connected wallet's USDC on Aptos. Null: not read, so no line shows.
  const balance = useUsdcBalance("aptos", aptos?.address ?? null, sent !== null);
  const capUnits = source.maxUsdc !== null ? parseAmount(source.maxUsdc) : null;
  const overCap = units !== null && capUnits !== null && units > capUnits;

  const recipientCheck = useMemo(() => {
    const r = recipient.trim();
    if (r === "") return { ok: false as const, error: null };
    if (toStellar) {
      return readStellarRecipient(r)
        ? { ok: true as const, error: null }
        : { ok: false as const, error: STELLAR_RECIPIENT_INVALID };
    }
    const c = evm ? checkAddressOn(evm, r) : checkSolanaAddress(r);
    return c.ok
      ? { ok: true as const, error: null }
      : { ok: false as const, error: c.error ?? "That is not a valid address." };
  }, [recipient, toStellar, evm]);

  // Solana: CCTP mints into a USDC token account. Whether it exists decides the price (Circle
  // opens a missing one for more), so the transfer waits until the lookup answers.
  const [solana, setSolana] = useState<RecipientResolution | null>(null);
  const [resolving, setResolving] = useState(false);
  useEffect(() => {
    if (to !== "solana" || !recipientCheck.ok) {
      setSolana(null);
      setResolving(false);
      return;
    }
    let cancelled = false;
    setResolving(true);
    resolveRecipient(recipient.trim())
      .then((r) => !cancelled && setSolana(r))
      .catch(() => !cancelled && setSolana(null))
      .finally(() => !cancelled && setResolving(false));
    return () => {
      cancelled = true;
    };
  }, [to, recipientCheck.ok, recipient]);
  const opensAccount = to === "solana" && solana?.status === "missing";
  const solanaUnknown =
    to === "solana" && recipientCheck.ok && (resolving || !solana || solana.status === "unknown");

  // Circle's quote for Aptos to this chain, refreshed while the form is open. None for Stellar.
  const healthKey = `${to}:${opensAccount}`;
  const [healthState, setHealthState] = useState<{ key: string; value: CircleHealth | null }>();
  const health = healthState?.key === healthKey ? healthState.value : null;
  useEffect(() => {
    if (sent || to === "stellar") return;
    let cancelled = false;
    const key = `${to}:${opensAccount}`;
    const domain = routeDestination(to).cctpDomainId;
    const load = async () => {
      const h = await getRouteHealth(APTOS_DOMAIN, domain, opensAccount);
      if (!cancelled) setHealthState({ key, value: h });
    };
    void load();
    const t = setInterval(load, HEALTH_MS);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [to, opensAccount, sent]);

  const tier = health?.tiers.standard ?? null;
  const plan: FeePlan | null = useMemo(() => {
    if (to === "stellar" || units === null || !tier) return null;
    const dest = routeDestination(to);
    return planEvmFee({
      amount: units,
      tier,
      destination: feeDestination(dest, opensAccount),
      xebraFee: flatFeeFor(dest.cctpDomainId, units),
    });
  }, [units, tier, to, opensAccount]);
  const routeDown =
    !toStellar && (health?.status === "down" || (healthState?.key === healthKey && !tier));
  const quoteError = routeDown
    ? `Circle cannot deliver from Aptos to ${nameOf(to)} right now${health?.reasons[0] ? `: ${health.reasons[0]}` : ""}. Nothing has been burned. Try again shortly.`
    : plan && !plan.ok && plan.kind === "cap"
      ? plan.reason
      : null;
  const amountError =
    units !== null && balance !== null && units > balance
      ? balance === 0n
        ? "You have no USDC on Aptos."
        : `You have ${formatUsdc6(balance)} USDC. Send that or less.`
      : overCap
        ? `The limit is ${source.maxUsdc} USDC per transfer.`
        : plan && !plan.ok && plan.kind !== "cap"
          ? plan.reason
          : null;

  const priced = toStellar ? units !== null : plan?.ok === true && !routeDown;
  // Into Stellar: can the account hold USDC? Asked when the address is whole, before any signing.
  const receive = useStellarReceiveCheck(
    recipient,
    toStellar,
    units !== null ? Number(units) / 1e6 : undefined,
  );
  const canSend =
    !receive.blocks &&
    Boolean(aptos) &&
    units !== null &&
    !overCap &&
    recipientCheck.ok &&
    !solanaUnknown &&
    priced &&
    step === "idle";

  const send = useCallback(async () => {
    if (!aptos || units === null) return;
    setError(null);
    const wallet = findAptosWallet(aptos.walletKey);
    if (!wallet) {
      setError(notSent("Your Aptos wallet is no longer available. Connect it again."));
      return;
    }
    setStep("preparing");
    let senderAddress: string | undefined;
    let envelope: AptosTxEnvelope | undefined;
    // Set once the wallet has the transaction: only errors after that are the wallet's.
    let handedOff = false;
    try {
      if ((await aptosWalletOnMainnet(wallet)) === false) {
        setError(
          notSent(
            `${wallet.name} is not on Aptos mainnet. Switch it to mainnet, then send again.`,
            "wrong_network",
          ),
        );
        return;
      }
      // The account the wallet will sign with now, which may not be the one it connected with.
      const sender = (await currentAptosAccount(wallet)) ?? aptos.address;
      senderAddress = sender;
      // Only this request, before anything is signed, may time out as "nothing was sent".
      const built = await fetchBeforeSigning<{
        error?: string;
        transaction?: { arguments: Parameters<typeof aptosBurnArgsFromJson>[0] };
        feeTransaction?: { function: string; typeArguments: string[]; functionArguments: string[] };
        envelope?: Record<keyof Omit<AptosTxEnvelope, "sender" | "chainId">, string>;
      }>("/api/aptos/build", {
        sender,
        amount: amount.trim(),
        to,
        recipient: recipient.trim(),
        ...(plan?.ok ? { maxFee: plan.maxFee.toString() } : {}),
      });
      if (built.timedOut) {
        reportError("aptos prepare timed out", BUILD_TIMED_OUT.raw);
        setError(BUILD_TIMED_OUT);
        return;
      }
      const { res } = built;
      const body: NonNullable<typeof built.body> = built.body ?? {};
      if (!res.ok || !body.transaction || !body.envelope) {
        // The server's words, not the wallet's: never read as "you cancelled".
        const message = body.error ?? "Could not prepare the transfer.";
        reportError("aptos prepare failed", message);
        setError(notSent(message));
        // A fee that moved is shown again from a fresh quote before anything is signed.
        if (res.status === 409 && to !== "stellar") {
          const domain = routeDestination(to).cctpDomainId;
          const h = await getRouteHealth(APTOS_DOMAIN, domain, opensAccount);
          setHealthState({ key: healthKey, value: h });
        }
        return;
      }
      // Read back, shape-checked, and refused unless it burns native USDC.
      const args = aptosBurnArgsFromJson(body.transaction.arguments);
      envelope = {
        sender: sender as `0x${string}`,
        sequenceNumber: BigInt(body.envelope.sequenceNumber),
        maxGasAmount: BigInt(body.envelope.maxGasAmount),
        gasUnitPrice: BigInt(body.envelope.gasUnitPrice),
        expirationTimestampSecs: BigInt(body.envelope.expirationTimestampSecs),
        chainId: 1,
      };
      setStep("signing");
      handedOff = true;
      const tx = await signAndSubmitAptos(wallet, args, envelope);
      // The burn is out; Xebra's fee is asked for next. Declining it does not undo the transfer.
      if (body.feeTransaction) {
        try {
          await signAndSubmitAptosCall(wallet, body.feeTransaction);
        } catch (err) {
          console.warn("xebra fee not sent", err);
        }
      }
      const r = { tx, to, at: Date.now() };
      const savedOk = remember(r);
      setSaved(savedOk);
      const flat = flatFeeFor(STELLAR_CCTP_DOMAIN, units);
      const got =
        to === "stellar" ? (units > flat ? units - flat : 0n) : plan?.ok ? plan.received : null;
      noteSent({
        tx,
        from: "aptos",
        to,
        sender,
        receiver: recipient.trim(),
        amount: got !== null ? formatUsdc6(got) : null,
        at: r.at,
        href: `/claim?tx=${encodeURIComponent(tx)}&src=${APTOS_DOMAIN}`,
      });
      setSent(r);
    } catch (err) {
      if (!handedOff) {
        // Nothing reached the wallet, so nothing was sent; the raw text goes to the console only.
        reportError("aptos prepare failed", err);
        setError(notSent("Could not prepare the transfer. Nothing was sent. Try again."));
        return;
      }
      const classified = classifyWalletError(err);
      reportError("aptos burn failed", classified.raw);
      if (!senderAddress || !envelope) {
        setError(classified);
        return;
      }
      const nextSeq =
        classified.kind === "declined" || classified.kind === "popup"
          ? null
          : await readAptosSequenceNumber(senderAddress).catch(() => null);
      setError(afterWalletError(classified, nextSeq, envelope.sequenceNumber));
    } finally {
      setStep("idle");
    }
  }, [aptos, units, amount, to, recipient, plan, opensAccount, healthKey]);

  const busy = step !== "idle" || sent !== null;
  const pickTo = (id: AptosDestination) => {
    setError(null);
    // An address for one kind of chain is never right for another.
    const kind = (d: AptosDestination) => (d === "solana" || d === "stellar" ? d : "evm");
    // Unless the address itself asked for this chain ("Switch to …").
    const carried = takeCarriedAddress(id);
    if (carried) setRecipient(carried);
    else if (kind(id) !== kind(to)) setRecipient("");
    setTo(id);
  };
  useRouteSync<AptosDestination>({
    to: routeTo,
    current: to,
    options: source.destinations,
    locked: busy,
    apply: pickTo,
    onToChange,
    onOptions,
  });

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  function startOver() {
    remember(null);
    setReviewing(false);
    setSaved(true);
    setSent(null);
    setError(null);
    setAmount("");
  }

  // What the person sees they get, from the same figures the burn is built from.
  const stellarFee = toStellar && units !== null ? flatFeeFor(STELLAR_CCTP_DOMAIN, units) : null;
  const gets = toStellar
    ? units !== null && stellarFee !== null && amountError === null
      ? formatUsdc6(units > stellarFee ? units - stellarFee : 0n)
      : null
    : plan?.ok && !routeDown
      ? formatUsdc6(plan.received)
      : null;
  const figures = {
    got: gets,
    paid: units !== null ? formatUsdc6(units) : null,
    fees: stellarFee !== null ? formatUsdc6(stellarFee) : plan?.ok ? formatUsdc6(plan.fee) : null,
  };

  let body: React.ReactNode;
  if (sent && sent.to === "stellar") {
    body = (
      <ToStellar
        tx={sent.tx}
        relayerEnabled={source.relayer}
        stellarAddress={stellarAddress}
        address={recipient.trim()}
        figures={figures}
        claim={(payer) => {
          if (!stellarKit) throw new Error("The Stellar wallet is still loading.");
          return claimOnStellar(stellarKit, payer, sent.tx, { url: "/api/aptos/claim", key: "tx" });
        }}
        onConnectStellar={() => openWallets(["stellar"])}
        onReset={startOver}
      />
    );
  } else if (sent) {
    body = (
      <Forwarded
        tx={sent.tx}
        to={sent.to as Exclude<AptosDestination, "stellar">}
        sentAt={sent.at}
        saved={saved}
        address={recipient.trim()}
        figures={figures}
        onReset={startOver}
      />
    );
  } else {
    const label =
      step === "preparing"
        ? "Preparing"
        : step === "signing"
          ? "Confirm in your wallet"
          : `Pay ${units !== null ? formatUsdc6(units) : amount.trim()} USDC`;
    const errorNotice = error && (
      <ErrorNotice
        error={fromClassified(error, { wallet: aptos?.walletName, chain: "Aptos" })}
        className="mt-5"
      />
    );
    body = reviewing ? (
      <ReviewScreen
        from="aptos"
        to={to}
        address={recipient.trim()}
        rows={
          toStellar
            ? units !== null && stellarFee !== null
              ? [
                  {
                    label: "You pay",
                    value: (
                      <>
                        <CoinLogo /> {formatUsdc6(units)} USDC
                      </>
                    ),
                  },
                  { label: "Xebra fee", value: `− ${formatUsdc6(stellarFee)} USDC` },
                  { label: "Delivery fee", value: "None into Stellar" },
                ]
              : []
            : plan?.ok && units !== null
              ? feeRows(units, plan)
              : []
        }
        receive={{ amount: gets }}
        after={[
          { label: "Network fee", value: "A little APT, in your wallet", wrap: true },
          {
            label: "Your wallet asks",
            value: "Twice: the burn, then Xebra's fee",
            wrap: true,
          },
          toStellar
            ? {
                label: "On Stellar",
                value: source.relayer
                  ? "Xebra finishes it for 1.02 USDC or more; for less, you finish it from a Stellar wallet"
                  : "You finish it from a Stellar wallet, for a few hundredths of an XLM",
                wrap: true,
              }
            : {
                label: `On ${nameOf(to)}`,
                value: `Circle delivers it. They need no ${evm?.nativeCurrency.symbol ?? "SOL"}`,
                wrap: true,
              },
          ...(toStellar ? [] : [{ label: "Arrives in", value: "A few minutes" }]),
        ]}
        result={
          quoteError
            ? { tone: "no", title: "Could not price this transfer", text: quoteError }
            : priced
              ? {
                  tone: "info",
                  title: "Ready to send",
                  text: toStellar
                    ? "Circle confirms it, then it is finished on Stellar."
                    : `Circle moves it to ${nameOf(to)}.`,
                }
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
    ) : (
      <>
        {sourcePicker}

        {routeTo === undefined && source.destinations.length > 1 && (
          <div className="field">
            <PickerLabel>Send to</PickerLabel>
            <ChainPicker<AptosDestination>
              legend="Destination chain"
              name="aptos-destination"
              options={source.destinations.map((id) => ({ id, name: nameOf(id) }))}
              value={to}
              onChange={pickTo}
              disabled={step !== "idle"}
            />
          </div>
        )}

        <AmountField
          id="aptos-amount"
          hint={source.maxUsdc !== null ? `Up to ${source.maxUsdc} USDC per transfer.` : undefined}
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
          id="aptos-recipient"
          label={`Their ${nameOf(to)} address`}
          value={recipient}
          onChange={(v) => {
            setRecipient(v);
            setError(null);
          }}
          placeholder={
            toStellar
              ? STELLAR_RECIPIENT_PLACEHOLDER
              : to === "solana"
                ? "Their Solana wallet"
                : "0x…"
          }
          disabled={step !== "idle"}
          receiver={{
            to,
            from: "aptos",
            options: source.destinations,
            error: recipientCheck.error,
            ok: recipientCheck.ok && !receive.blocks && !solanaUnknown,
            onSwitch: onToChange,
          }}
        >
          {toStellar && readStellarRecipient(recipient)?.muxed && (
            <p className="hint">{stellarRecipientHint(recipient)}</p>
          )}
          {to === "solana" && (
            <SolanaReceiveLine resolving={resolving} recipient={solana} valid={recipientCheck.ok} />
          )}
          {toStellar && <StellarReceiveLine check={receive.check} />}
        </AddressField>

        <TheyGet
          value={gets}
          pending={
            units === null || amountError !== null || quoteError !== null || toStellar ? "—" : "…"
          }
          htmlFor="aptos-amount"
        />

        {quoteError && (
          <Notice tone="alarm" title="Could not price this transfer" className="mb-5">
            {quoteError}
          </Notice>
        )}
        {errorNotice}

        <SendCta
          disabled={Boolean(aptos) && !canSend}
          onClick={aptos ? () => setReviewing(true) : () => openWallets(["aptos"])}
        >
          {aptos ? "Continue" : "Connect wallet to continue"}
        </SendCta>
      </>
    );
  }

  return (
    <>
      <h2 id="bridge-heading" className="sr-only">
        Bridge USDC from Aptos to {nameOf(to)}
      </h2>
      <SendBody>{body}</SendBody>
    </>
  );
}

/** A burn Circle forwards: on its way, followed until Circle has delivered it. */
function Forwarded({
  tx,
  to,
  sentAt,
  saved = true,
  address,
  figures,
  onReset,
}: {
  tx: `0x${string}`;
  to: Exclude<AptosDestination, "stellar">;
  sentAt: number;
  saved?: boolean;
  address: string;
  figures: SentFigures;
  onReset: () => void;
}) {
  const dest = routeDestination(to);
  const [delivery, setDelivery] = useState<DeliveryView | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const d = await getDelivery(tx, APTOS_DOMAIN);
      if (cancelled) return;
      setDelivery(d);
      if (d.status === "known" && d.state === "delivered") {
        remember(null);
        noteArrived(tx);
        return;
      }
      timer = setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tx]);

  const early =
    delivery?.status === "known" &&
    delivery.state === "claimable" &&
    Date.now() - sentAt < CLAIM_GRACE_MS;
  const shown: DeliveryView | null = early
    ? { status: "known", state: "forwarding", forwardTxHash: null, reason: null }
    : delivery;

  return (
    <ForwardedProgress
      from="aptos"
      sourceName="Aptos"
      tx={tx}
      burnUrl={explorer(tx)}
      delivery={shown}
      destination={dest}
      claimHref={`/claim?tx=${encodeURIComponent(tx)}&src=${APTOS_DOMAIN}`}
      eta="This usually takes a few minutes."
      address={address}
      figures={figures}
      saved={saved}
      onReset={onReset}
    />
  );
}

export interface RelayerAnswer {
  status?: string;
  hash?: string;
  reason?: string;
}

export function nextDelivery(
  current: Delivery,
  answer: RelayerAnswer | null | undefined,
): Delivery {
  if (current.kind === "done" || current.kind === "stuck") {
    return current;
  }
  if (!answer) {
    return { kind: "idle" };
  }
  if (answer.status === "delivered" || (answer.status === "submitted" && Boolean(answer.hash))) {
    return { kind: "done", hash: answer.hash ?? null };
  }
  if (answer.status === "refused" || answer.status === "failed") {
    return {
      kind: "stuck",
      message: answer.reason ?? "The mint could not be completed.",
    };
  }
  return { kind: "idle" };
}

/**
 * A burn into Stellar: wait for Circle to attest it, then have the relayer finish the mint, or let
 * the sender finish it from a Stellar wallet. The same steps and screen as Sui to Stellar.
 */
function ToStellar({
  tx,
  relayerEnabled,
  stellarAddress,
  address,
  figures,
  claim,
  onConnectStellar,
  onReset,
}: {
  tx: `0x${string}`;
  relayerEnabled: boolean;
  stellarAddress: string | null;
  address: string;
  figures: SentFigures;
  claim: (payer: string) => Promise<{ hash: string; delivered: boolean }>;
  onConnectStellar: () => void;
  onReset: () => void;
}) {
  const [attest, setAttest] = useState<Attest>("unknown");
  const [delivery, setDelivery] = useState<Delivery>({ kind: "idle" });
  const [recipient, setRecipient] = useState<string | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [pollError, setPollError] = useState(false);
  const completing = useRef(false);
  const isTerminal = delivery.kind === "done" || delivery.kind === "stuck";
  const deliveryRef = useRef(delivery);
  deliveryRef.current = delivery;

  useEffect(() => {
    if (isTerminal) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let consecutiveFailures = 0;

    async function tick() {
      try {
        const s = await fetch(`/api/aptos/status?tx=${tx}`, { cache: "no-store" });
        if (!s.ok) {
          throw new Error(`Status service answered ${s.status}`);
        }
        const body = (await s.json()) as {
          state?: Attest;
          delivered?: boolean;
          recipient?: string;
          refusal?: string;
        };
        const state: Attest = body.state ?? "unknown";
        if (cancelled) return;
        consecutiveFailures = 0;
        setPollError(false);
        setAttest(state);
        if (body.recipient) setRecipient(body.recipient);

        if (state === "complete" && body.delivered) {
          setDelivery({ kind: "done", hash: null });
          remember(null);
          noteArrived(tx);
          return;
        }
        if (state === "complete" && body.refusal) {
          setDelivery({
            kind: "stuck",
            message: `This burn cannot be completed on Stellar (${body.refusal}).`,
          });
          return;
        }
        if (state === "complete" && relayerEnabled && !completing.current) {
          completing.current = true;
          setDelivery({ kind: "completing" });
          try {
            const c = await fetch("/api/stellar-inbound/complete", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ src: APTOS_DOMAIN, tx }),
            });
            const result = (await c.json()) as RelayerAnswer;
            const next = nextDelivery(deliveryRef.current, result);
            setDelivery(next);
            if (next.kind === "done") {
              remember(null);
              noteArrived(tx);
              return;
            }
            if (next.kind === "stuck") {
              return;
            }
          } catch {
            setDelivery({ kind: "idle" });
          } finally {
            completing.current = false;
          }
        }
      } catch {
        completing.current = false;
        if (cancelled) return;
        consecutiveFailures += 1;
        if (shouldShowPollNotice(consecutiveFailures)) {
          setPollError(true);
        }
      }
      if (!cancelled) {
        const delay = nextPollDelay(consecutiveFailures, POLL_MS);
        timer = setTimeout(tick, delay);
      }
    }

    void tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tx, isTerminal, relayerEnabled]);

  async function onClaim() {
    if (!stellarAddress) return;
    setClaimError(null);
    setClaiming(true);
    try {
      const r = await claim(stellarAddress);
      setDelivery({ kind: "done", hash: r.delivered ? null : r.hash });
      remember(null);
      noteArrived(tx);
    } catch (err) {
      setClaimError(reportError("aptos claim on stellar failed", err));
    } finally {
      setClaiming(false);
    }
  }

  return (
    <Progress
      digest={tx}
      from="aptos"
      sourceName="Aptos"
      burnUrl={explorer(tx)}
      attest={attest}
      delivery={delivery}
      relayerEnabled={relayerEnabled}
      recipient={recipient}
      address={address}
      figures={figures}
      stellarAddress={stellarAddress}
      claiming={claiming}
      claimError={claimError}
      onClaim={onClaim}
      onConnectStellar={onConnectStellar}
      onRetry={() => setDelivery({ kind: "idle" })}
      onReset={onReset}
      notices={
        pollError ? (
          <Notice tone="info" title="We can't reach the status service right now" className="mt-3">
            Your transfer is safe on chain; this page keeps trying.
          </Notice>
        ) : null
      }
    />
  );
}
