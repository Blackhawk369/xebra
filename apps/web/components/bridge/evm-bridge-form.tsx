"use client";

import type { CircleHealth } from "@xebra/cctp-client";
import type { BurnRecipient } from "@xebra/cctp-evm";
import {
  CLAIM_ONLY_DOMAINS,
  type DeepLink,
  type EnabledRoutes,
  type EvmChain,
  type FeePlan,
  type FeeTier,
  type RouteDestinationId,
  checkAddressOn,
  checkSolanaAddress,
  evmDestinationsFrom,
  evmSendsToStellar,
  evmSendsToSui,
  explorerTxUrl,
  feeRuleFor,
  flatFeeFor,
  formatUsdc6,
  parseUsdc6,
  planEvmFee,
  planWrapperFee,
  speedFeeFor,
  wrapperFor,
} from "@xebra/sdk/core";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { bytesToHex } from "viem";
import { takeCarriedAddress } from "../../lib/address-family";
import { friendlyAmountError } from "../../lib/amount-error";
import { type DeliveryView, getDelivery, getRouteHealth } from "../../lib/circle-status";
import { env } from "../../lib/env";
import {
  ARC_GAS_RESERVE_UNITS,
  EVM_STEP_LABEL,
  getUsdcBalance6,
  spendableUsdc,
  submitEvmBridge,
  watchBurn,
} from "../../lib/evm-bridge";
import { ensureChain } from "../../lib/evm-rpc";
import { type WrapperSettings, getWrapperSettings, termsFor } from "../../lib/evm-wrapper";
import { formatError, reportError } from "../../lib/format-error";
import { linkFields } from "../../lib/link-prefill";
import { unitsToInput } from "../../lib/max-amount";
import { noteArrived, noteSent } from "../../lib/my-transfers";
import {
  type RouteDestination,
  feeDestination,
  routeDestination,
} from "../../lib/route-destination";
import { type RecipientResolution, resolveRecipient } from "../../lib/solana-recipient";
import { firstTo, useRouteSync } from "../../lib/use-route-sync";
import { type UserError, describeError, messageError } from "../../lib/user-error";
import { ErrorNotice } from "../ui/error-notice";
import { Notice } from "../ui/notice";
import { StripeRule } from "../ui/stripe-rule";
import { useWallets } from "../wallet/wallet-provider";
import { ChainPicker, PickerLabel } from "./chain-picker";
import { EvmStellarPanel } from "./evm-stellar-panel";
import { CHECK_DONE, CHECK_PENDING, CHECK_STEP, STUCK_LEAD } from "./progress-words";
import { CopyButton, DeliveryStatus, type ReceiptRoute } from "./receipt";
import { UseMyWallet } from "./recipient-panels";
import { RouteTrack } from "./route-track";
import { SolanaReceiveLine } from "./send-receiver";
import {
  AddressField,
  AmountField,
  CoinLogo,
  DonePass,
  LeaveLine,
  MovingScreen,
  ReviewScreen,
  SendBody,
  SendCta,
  TheyGet,
  today,
} from "./send-ui";
import { type Speed, SpeedPicker } from "./speed-picker";
import { useDebouncedAmountError } from "./use-debounced-error";

/**
 * Moving USDC between Arc and another EVM chain, or from Arc to Solana, by calling Circle's
 * contracts directly.
 *
 * The sibling of `StellarBridgeForm`, and deliberately a sibling and not a branch inside it. That
 * form talks to a Soroban contract that bounds the fee and fixes the hook. This one calls Circle
 * directly unless the source chain has Xebra's own wrapper pinned and switched on
 * (`NEXT_PUBLIC_ARC_USE_WRAPPER`); either way every bound is applied here before signing
 * (`packages/sdk/src/core/fees/evm.ts`, `lib/evm-bridge.ts`), and through the wrapper the contract applies
 * them again. The two forms never share a code path that money runs through.
 *
 * # What is different for the person
 *
 *   - **The wallet has to be on the source chain.** Circle's contracts have one address on every
 *     chain, so a read made on the wrong chain answers plausibly and wrongly. Nothing is read or
 *     sent until the wallet says it is on the chain the transfer starts from; until then the
 *     button is "Switch wallet to …".
 *   - **Two prompts.** An approval for the amount, then the transfer.
 *   - **The fee comes out of the amount.** The wallet is debited what was typed and the recipient
 *     is minted the rest. There is no fee of ours on this route.
 *   - **A speed, where there is one to choose.** See `SpeedPicker`.
 */

/**
 * How long Circle is given to deliver before an attested transfer is called claimable.
 *
 * Circle's record of a burn can show it attested a moment before it shows the delivery under way.
 * Every transfer made here asks for delivery, so in that window "claimable" means "not picked up
 * yet", and sending someone to pay gas for a mint Circle is about to do would be the wrong advice.
 */
const CLAIM_GRACE_MS = 10 * 60_000;

/** Stop polling after ~30 minutes without progress. */
const POLL_CAP_MS = 30 * 60_000;

/** How many consecutive status poll failures before alerting the user. */
const CONSECUTIVE_POLL_FAILURES_THRESHOLD = 5;

/** Backoff interval when consecutive poll failures occur. */
const POLL_BACKOFF_MS = 30_000;

/** The speed a route actually has: Fast only where the chain offers it and Circle is quoting it. */
function tierFor(health: CircleHealth | null, source: EvmChain, speed: Speed): FeeTier | null {
  const tiers = health?.tiers;
  if (!tiers) return null;
  if (speed === "fast" && source.fast) return tiers.fast;
  return tiers.standard;
}

interface Sent {
  destination: RouteDestination;
  fast: boolean;
  at: number;
  /** For the receipt only, fixed at signing: who it went to, what left the wallet, the fees. */
  recipient: string;
  paid: bigint;
  fee: bigint;
}

export function EvmBridgeForm({
  source,
  routes,
  sourcePicker,
  onBusyChange,
  prefill,
  to,
  onToChange,
  onOptions,
}: {
  /** The To tile's pick on the send screen; the form's own picker is hidden while it is given. */
  to?: string;
  onToChange?: (id: string) => void;
  onOptions?: (ids: readonly string[]) => void;
  source: EvmChain;
  routes: EnabledRoutes;
  /** The "Send from" control, owned by the screen because it chooses which form this is. */
  sourcePicker?: React.ReactNode;
  /** True while a transfer is being signed or its receipt is on show. */
  onBusyChange?: (busy: boolean) => void;
  /** What a link asked to have filled in. Applied once; never submits. */
  prefill?: DeepLink | null;
}) {
  const { connections, open: openWallets, syncEvmChain } = useWallets();
  const wallet = connections.evm ?? null;
  const address = wallet?.address ?? null;
  const provider = wallet?.provider ?? null;
  /** How failures name the wallet and network in their messages. */
  const errorContext = { wallet: wallet?.walletName, chain: source.name };
  // Unknown is not "yes". A wallet that will not say which chain it is on is asked to switch.
  const onSource = wallet?.chainId === source.chainId;

  const destinations = useMemo(
    () => evmDestinationsFrom(source.id, routes).map(routeDestination),
    [source.id, routes],
  );
  const [destId, setDestId] = useState<RouteDestinationId>(() =>
    firstTo(
      to,
      destinations.map((d) => d.id),
      destinations[0]?.id ?? "arc",
    ),
  );
  const dest = useMemo(() => routeDestination(destId), [destId]);
  // Stellar and Sui are offered beside the others but sent by their own panel: no Circle delivery
  // to price, and Xebra's relayers finish them.
  const stellarOffered = evmSendsToStellar(source.id, routes);
  const suiOffered = evmSendsToSui(source.id, routes);
  const [relayedTo, setRelayedTo] = useState<"stellar" | "sui" | null>(() =>
    to === "stellar" && stellarOffered
      ? "stellar"
      : to === "sui" && suiOffered
        ? "sui"
        : destinations.length > 0
          ? null
          : stellarOffered
            ? "stellar"
            : suiOffered
              ? "sui"
              : null,
  );

  // Xebra's wrapper on this chain, when the build uses it, and its live settings: `undefined` while
  // the first read is out, null when it could not be read. A transfer is never priced without them.
  const wrapperAddress = wrapperFor(source, env.arcUseWrapper);
  const [wrapperSettings, setWrapperSettings] = useState<WrapperSettings | null | undefined>(
    undefined,
  );

  const [amountInput, setAmountInput] = useState("5");
  const [recipientInput, setRecipientInput] = useState("");

  // What a link wrote for Stellar or Sui, handed to their panel.
  const [linked, setLinked] = useState<{
    to: "stellar" | "sui";
    amount?: string;
    recipient?: string;
  } | null>(null);

  // A link's fields go in once; a destination this source does not send to is skipped, and so are
  // the amount and recipient written for it.
  const prefillApplied = useRef(false);
  useEffect(() => {
    if (!prefill || prefillApplied.current) return;
    prefillApplied.current = true;
    const fields = linkFields(prefill, [
      ...destinations.map((d) => d.id),
      ...(stellarOffered ? ["stellar" as const] : []),
      ...(suiOffered ? ["sui" as const] : []),
    ]);
    if (fields.to === "stellar" || fields.to === "sui") {
      setRelayedTo(fields.to);
      setLinked({ ...fields, to: fields.to });
      return;
    }
    if (fields.to) {
      setRelayedTo(null);
      setDestId(fields.to);
    }
    if (fields.amount) setAmountInput(fields.amount);
    if (fields.recipient) setRecipientInput(fields.recipient);
  }, [prefill, destinations, stellarOffered, suiOffered]);
  const [speed, setSpeed] = useState<Speed>("fast");
  const [healthState, setHealthState] = useState<{
    key: string;
    value: CircleHealth | null;
  } | null>(null);
  /** Null while unknown — an unread balance must not read as "you have nothing". */
  const [balance, setBalance] = useState<bigint | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<UserError | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  // What the receipt describes, fixed at signing so nothing chosen afterwards can rewrite it.
  const [sent, setSent] = useState<Sent | null>(null);
  const [reverted, setReverted] = useState(false);
  /** The burn is mined and did not revert. Display only: the stripe after "Leaves <chain>". */
  const [confirmed, setConfirmed] = useState(false);
  const [delivery, setDelivery] = useState<DeliveryView | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [stalled, setStalled] = useState(false);
  /** The review screen is open: what is about to be signed, before the wallet is asked. */
  const [reviewing, setReviewing] = useState(false);

  const busy = submitting || Boolean(txHash);
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);

  const amount = useMemo(() => {
    try {
      return parseUsdc6(amountInput);
    } catch {
      return null;
    }
  }, [amountInput]);

  const amountError = useMemo(() => {
    if (amountInput.trim() === "") return null;
    try {
      return parseUsdc6(amountInput) <= 0n ? "Enter an amount greater than zero." : null;
    } catch {
      return friendlyAmountError(amountInput, 6);
    }
  }, [amountInput]);

  const recipientCheck = useMemo(
    () =>
      dest.evm ? checkAddressOn(dest.evm, recipientInput) : checkSolanaAddress(recipientInput),
    [dest, recipientInput],
  );

  // Solana only. CCTP mints into a USDC token account, not a wallet, so the wallet typed is
  // resolved to its account before anything is priced. A missing account is a price, not a wall:
  // Circle opens it during delivery for a higher fee, and the burn says so in its hook.
  const [solanaRecipient, setSolanaRecipient] = useState<RecipientResolution | null>(null);
  const [resolving, setResolving] = useState(false);
  useEffect(() => {
    if (dest.evm || !recipientCheck.ok) {
      setSolanaRecipient(null);
      setResolving(false);
      return;
    }
    let cancelled = false;
    setResolving(true);
    resolveRecipient(recipientInput.trim())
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
  }, [dest.evm, recipientCheck.ok, recipientInput]);
  const opensAccount = !dest.evm && solanaRecipient?.status === "missing";
  // Not knowing is not "it exists": pricing as if it did would under-pay Circle for a wallet that
  // needs its account opened, so an unverified Solana recipient holds the transfer instead.
  const recipientUnverified =
    !dest.evm &&
    recipientCheck.ok &&
    (resolving || !solanaRecipient || solanaRecipient.status === "unknown");

  // A health reading only counts for the route it was taken for, and on Solana for whether it
  // priced opening the account.
  const healthKey = `${source.cctpDomainId}>${dest.cctpDomainId}:${opensAccount}`;
  const health = healthState?.key === healthKey ? healthState.value : null;
  const healthUnavailable = healthState?.key === healthKey && healthState.value === null;

  // Ask whether Circle can carry this route before anyone is invited to sign. Re-checked every
  // minute while the page is open, and again immediately before signing.
  useEffect(() => {
    let cancelled = false;
    const key = `${source.cctpDomainId}>${dest.cctpDomainId}:${opensAccount}`;
    const check = () =>
      getRouteHealth(source.cctpDomainId, dest.cctpDomainId, opensAccount).then((h) => {
        if (!cancelled) setHealthState({ key, value: h });
      });
    void check();
    const timer = setInterval(check, 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [source.cctpDomainId, dest.cctpDomainId, opensAccount]);

  const fastOffered = source.fast && Boolean(health?.tiers?.fast);
  const chosenSpeed: Speed = fastOffered ? speed : "standard";
  const tier = tierFor(health, source, chosenSpeed);

  // The wrapper's settings change only through its timelock, but a pause is instant: re-read every
  // minute, and again just before signing.
  useEffect(() => {
    if (!wrapperAddress) return;
    let cancelled = false;
    const read = () =>
      getWrapperSettings(source.cctpDomainId).then((s) => {
        if (!cancelled) setWrapperSettings(s);
      });
    void read();
    const timer = setInterval(read, 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [wrapperAddress, source.cctpDomainId]);

  /** Prices a transfer the way it will be sent: through the wrapper, or straight to Circle. */
  const planFor = useCallback(
    (
      value: bigint,
      feeTier: FeeTier,
      destination: RouteDestination,
      opening: boolean,
      settings: WrapperSettings | null | undefined,
    ): FeePlan | null => {
      const feeDest = feeDestination(destination, opening);
      if (!wrapperAddress)
        // Straight to Circle: Xebra's flat fee comes out of the amount, paid after the burn.
        return planEvmFee({
          amount: value,
          tier: feeTier,
          destination: feeDest,
          xebraFee: flatFeeFor(destination.cctpDomainId, value),
        });
      if (!settings) return null;
      return planWrapperFee({
        amount: value,
        tier: feeTier,
        destination: feeDest,
        terms: termsFor(settings, destination.cctpDomainId),
        opensAccount: opening,
        sourceName: source.name,
      });
    },
    [wrapperAddress, source.name],
  );

  const plan = useMemo(
    () =>
      amount !== null && amount > 0n && tier
        ? planFor(amount, tier, dest, opensAccount, wrapperSettings)
        : null,
    [amount, tier, dest, opensAccount, wrapperSettings, planFor],
  );
  const minimumProblem =
    plan && !plan.ok && (plan.kind === "minimum" || plan.kind === "maximum") ? plan.reason : null;
  const amountProblem = amountError ?? minimumProblem;
  const amountShown = useDebouncedAmountError(amountInput, amountProblem, amount === null);
  const quoteError =
    plan && !plan.ok && plan.kind === "cap"
      ? plan.reason
      : wrapperAddress && wrapperSettings === null
        ? `We could not read Xebra's contract on ${source.name} just now. Try again in a moment.`
        : healthUnavailable
          ? "We could not get Circle's delivery fee just now. Try again in a moment."
          : null;

  // The wallet's USDC on the source chain. Only asked once the wallet is known to be on that
  // chain: the token address is a different contract, or nothing at all, anywhere else.
  //
  // `txHash` is a dependency without being read: a completed transfer is exactly when the figure
  // on screen has gone stale.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refetch after a completed transfer.
  useEffect(() => {
    if (!provider || !address || !onSource) {
      setBalance(null);
      return;
    }
    let cancelled = false;
    getUsdcBalance6(provider, source, address)
      .then((b) => {
        if (!cancelled) setBalance(b);
      })
      .catch(() => {
        // A failed read must not look like a zero balance. Leave it unknown; the transfer checks
        // again itself before it asks for a signature.
        if (!cancelled) setBalance(null);
      });
    return () => {
      cancelled = true;
    };
  }, [provider, address, onSource, source, txHash]);

  // Only a *known* shortfall blocks. An unread balance is not a zero balance.
  const spendable = balance === null ? null : spendableUsdc(source, balance);
  const short = spendable !== null && amount !== null && amount > spendable;
  // Null until the balance has been read, so Max is never offered on a guess.
  const maxInput = spendable !== null && spendable > 0n ? unitsToInput(spendable, 6) : null;

  // Poll until Circle reports an outcome. As on the Stellar receipt, except that "claimable" is
  // not final here until Circle has had time to deliver (`CLAIM_GRACE_MS`).
  useEffect(() => {
    if (!txHash || !sent || reverted) {
      setDelivery(null);
      setPollError(null);
      setStalled(false);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let consecutiveFailures = 0;

    const poll = async () => {
      const result = await getDelivery(txHash, source.cctpDomainId);
      if (cancelled) return;

      if (result.status === "known") {
        consecutiveFailures = 0;
        setPollError(null);
        setDelivery(result);
        if (result.state === "delivered") noteArrived(txHash);
      } else {
        consecutiveFailures += 1;
        if (consecutiveFailures >= CONSECUTIVE_POLL_FAILURES_THRESHOLD) {
          setPollError("can't reach the status service");
        }
        setDelivery(result);
      }

      const waited = Date.now() - sent.at;
      const settled =
        result.status === "known" &&
        (result.state === "delivered" ||
          result.state === "failed" ||
          (result.state === "claimable" && waited >= CLAIM_GRACE_MS));

      if (settled) return;

      if (waited >= POLL_CAP_MS) {
        setStalled(true);
        return;
      }

      const delay =
        consecutiveFailures >= CONSECUTIVE_POLL_FAILURES_THRESHOLD
          ? POLL_BACKOFF_MS
          : waited < 120_000
            ? 5_000
            : 15_000;
      timer = setTimeout(poll, delay);
    };
    void poll();

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [txHash, sent, reverted, source.cctpDomainId]);

  // Within the grace period an attested-but-undelivered transfer is shown as what it almost
  // certainly is: on its way.
  const shownDelivery: DeliveryView | null =
    delivery?.status === "known" &&
    delivery.state === "claimable" &&
    sent &&
    Date.now() - sent.at < CLAIM_GRACE_MS
      ? { ...delivery, state: "forwarding" }
      : delivery;

  function chooseDestination(id: RouteDestinationId) {
    if (id === destId) return;
    // Between EVM chains the address stays: the same key controls the same address on each, and
    // it is checked again against the new chain's own unsafe addresses. To or from Solana it is
    // cleared, because an address valid on one is never valid on the other, unless the address
    // itself asked for this chain ("Switch to …").
    const carried = takeCarriedAddress(id);
    if (carried) setRecipientInput(carried);
    else if ((id === "solana") !== (destId === "solana")) setRecipientInput("");
    setDestId(id);
    setSubmitError(null);
  }

  const connect = useCallback(() => openWallets(["evm"]), [openWallets]);

  async function switchChain() {
    if (!provider) return;
    setSwitching(true);
    setSubmitError(null);
    try {
      await ensureChain(provider, source);
    } catch (err) {
      reportError("network switch failed", err);
      setSubmitError(describeError(err, errorContext));
    } finally {
      // Asked whatever happened: a wallet that switched without announcing it is still on the
      // right chain, and one that announced without switching is not.
      await syncEvmChain();
      setSwitching(false);
    }
  }

  const ready =
    Boolean(provider && address && onSource && plan?.ok && recipientCheck.ok) &&
    !recipientUnverified &&
    !short &&
    health?.status !== "down" &&
    !submitting;

  async function bridge() {
    if (!provider || !address || !plan?.ok || amount === null || !recipientCheck.ok) return;
    setSubmitting(true);
    setSubmitError(null);
    setTxHash(null);
    setReverted(false);
    setConfirmed(false);
    const destination = dest;
    const speedAtSigning = chosenSpeed;
    // What the burn names as recipient, fixed now. For Solana: the resolved token account, never
    // the wallet; and the wallet only as the owner Circle opens that account for, if it must.
    const opening = opensAccount;
    let recipient: BurnRecipient;
    if (destination.evm) {
      recipient = recipientInput.trim();
    } else {
      if (!solanaRecipient || recipientUnverified || !recipientCheck.bytes) {
        setSubmitting(false);
        return;
      }
      recipient = {
        kind: "solana",
        tokenAccount: bytesToHex(solanaRecipient.tokenAccountBytes),
        createAccountFor: opening ? bytesToHex(recipientCheck.bytes) : undefined,
      };
    }
    const priceNow = async (): Promise<
      { tier: FeeTier; maxFee: bigint; fee: bigint; burn: bigint; xebraFee: bigint } | string
    > => {
      // Through the wrapper its settings are read again too: a pause or a lowered cap is instant.
      const settings = wrapperAddress ? await getWrapperSettings(source.cctpDomainId) : undefined;
      if (wrapperAddress) {
        setWrapperSettings(settings);
        if (!settings) return `We could not read Xebra's contract on ${source.name} just now.`;
      }
      const fresh = await getRouteHealth(source.cctpDomainId, destination.cctpDomainId, opening);
      setHealthState({ key: healthKey, value: fresh });
      if (fresh?.status === "down") {
        return `Circle is not able to deliver to ${destination.name} right now. ${fresh.reasons[0] ?? ""}`.trim();
      }
      const freshTier = tierFor(fresh, source, speedAtSigning);
      if (!freshTier) {
        return speedAtSigning === "fast" && fresh?.tiers?.standard
          ? "Circle is not offering Fast on this route right now. Choose Standard, or try again shortly."
          : "We could not get Circle's delivery fee just now.";
      }
      const latest = planFor(amount, freshTier, destination, opening, settings);
      if (!latest) return `We could not read Xebra's contract on ${source.name} just now.`;
      return latest.ok
        ? {
            tier: freshTier,
            maxFee: latest.maxFee,
            fee: latest.fee,
            burn: latest.burn,
            xebraFee: latest.xebraFee,
          }
        : latest.reason;
    };

    try {
      // The check the page already ran may be a minute old. Ask again now that the user has
      // committed, because this is the last moment declining costs nothing.
      const priced = await priceNow();
      if (typeof priced === "string") {
        setSubmitError(messageError(`${priced} Nothing was sent.`));
        return;
      }
      // Circle's fee drifts by a few percent over minutes. If the total went up, stop and show it
      // instead of signing a number the user did not see. Through the wrapper a small rise is
      // often absorbed by Xebra's own fee, and then the total, which is what the user saw, holds.
      if (priced.fee > plan.fee) {
        setSubmitError(
          messageError(
            `The fee moved while you were reviewing: it is now ${formatUsdc6(priced.fee)} USDC, was ${formatUsdc6(plan.fee)}. Nothing was sent. Check the new total and confirm again.`,
            { title: "The fee changed while you were reviewing" },
          ),
        );
        return;
      }

      const { txHash: hash } = await submitEvmBridge({
        provider,
        from: address,
        source,
        destination,
        recipient,
        // The burn: through the wrapper the whole amount, straight to Circle the amount less
        // Xebra's flat fee, which is sent next to Xebra's fee address.
        amount: priced.burn,
        maxFee: priced.maxFee,
        finality: priced.tier.finalityThreshold,
        via: wrapperAddress ? { address: wrapperAddress, maxWrapperFee: priced.fee } : null,
        xebraFee:
          !wrapperAddress && priced.xebraFee > 0n && env.feeAddresses.evm
            ? {
                address: env.feeAddresses.evm,
                amount: priced.xebraFee,
                // The rule `flatFeeFor` priced it with, named in the fee's tag.
                rule: feeRuleFor({ to: destination.cctpDomainId }).id,
              }
            : null,
        onStep: (s) => setStep(EVM_STEP_LABEL[s](source.name)),
        // An approval can take minutes on a busy chain; the fee is asked for again after it.
        currentMaxFee: async () => {
          const again = await priceNow();
          if (typeof again === "string") {
            throw new Error(
              `${again} Nothing was burned; the approval is still in place. Send again.`,
            );
          }
          return again.maxFee;
        },
      });

      // The burn is submitted and cannot be recalled. Circle attests it and its forwarding
      // service mints on the destination; the effect above watches for the outcome.
      setSent({
        destination,
        fast: priced.tier.finalityThreshold === 1000,
        at: Date.now(),
        recipient: recipientInput.trim(),
        paid: amount,
        fee: priced.fee,
      });
      setTxHash(hash);
      // Listed once the burn is on chain: only an address that was actually sent to counts as
      // "sent before", and only a transfer that left shows under Recent transfers.
      noteSent({
        tx: hash,
        from: source.id,
        to: destination.id,
        sender: address,
        receiver: recipientInput.trim(),
        amount: formatUsdc6(amount - priced.fee),
        at: Date.now(),
        href: `/claim?tx=${encodeURIComponent(hash)}&src=${source.cctpDomainId}`,
      });
      // Only a revert changes what the page says, so that is all this waits to hear.
      void watchBurn(provider, hash, source)
        .then((outcome) => {
          if (outcome === "reverted") setReverted(true);
          else setConfirmed(true);
        })
        .catch(() => undefined);
    } catch (err) {
      reportError("transfer failed", err);
      setSubmitError(describeError(err, errorContext));
    } finally {
      setSubmitting(false);
      setStep(null);
      void syncEvmChain();
    }
  }

  function startAgain() {
    setReviewing(false);
    setTxHash(null);
    setSent(null);
    setReverted(false);
    setConfirmed(false);
    setSubmitError(null);
    setPollError(null);
    setStalled(false);
  }

  const receiptRoute: ReceiptRoute | undefined =
    txHash && sent
      ? {
          eta: sent.fast
            ? "A Fast transfer usually lands in under a minute."
            : `A Standard transfer from ${source.name} usually takes ${source.standardEta}.`,
          burnUrl: explorerTxUrl(source, txHash),
          claimHref: `/claim?tx=${encodeURIComponent(txHash)}&src=${source.cctpDomainId}`,
          expires: sent.fast,
          claimableLine: `Circle has attested this transfer but has not delivered it to ${sent.destination.name}.`,
        }
      : undefined;

  const fastFee =
    amount !== null && amount > 0n && health?.tiers?.fast
      ? speedFeeFor(amount, health.tiers.fast.minimumFeePpb)
      : null;

  const pickerOptions: Array<{ id: RouteDestinationId | "stellar" | "sui"; name: string }> = [
    ...destinations,
    ...(stellarOffered ? [{ id: "stellar" as const, name: "Stellar" }] : []),
    ...(suiOffered ? [{ id: "sui" as const, name: "Sui" }] : []),
  ];
  const pickDestination = (id: RouteDestinationId | "stellar" | "sui") => {
    if (id === "stellar" || id === "sui") {
      setRelayedTo(id);
    } else {
      setRelayedTo(null);
      chooseDestination(id);
    }
  };
  useRouteSync<RouteDestinationId | "stellar" | "sui">({
    to,
    current: relayedTo ?? destId,
    options: pickerOptions.map((o) => o.id),
    locked: busy,
    apply: pickDestination,
    onToChange,
    onOptions,
  });
  const destinationPicker = to === undefined && pickerOptions.length > 1 && (
    <div className="mt-6">
      <PickerLabel>Send to</PickerLabel>
      <ChainPicker
        legend="Destination chain"
        name="evm-destination-chain"
        options={pickerOptions}
        value={relayedTo ?? destId}
        onChange={pickDestination}
        disabled={busy}
      />
    </div>
  );

  // Where Circle does not deliver (Stellar, Sui, or a chain the recipient claims on), its own panel.
  const claimedOn =
    !relayedTo && dest.evm && CLAIM_ONLY_DOMAINS.includes(dest.cctpDomainId) ? dest.evm : null;
  if (relayedTo || claimedOn) {
    const initial = linked && linked.to === relayedTo ? linked : null;
    return (
      <>
        <h2 id="bridge-heading" className="sr-only">
          Bridge USDC from {source.name} to{" "}
          {claimedOn ? claimedOn.name : relayedTo === "sui" ? "Sui" : "Stellar"}
        </h2>
        <SendBody>
          <EvmStellarPanel
            key={`${claimedOn?.id ?? relayedTo ?? "stellar"}${initial ? "-linked" : ""}`}
            {...(initial?.amount ? { initialAmount: initial.amount } : {})}
            {...(initial?.recipient ? { initialRecipient: initial.recipient } : {})}
            source={source}
            to={claimedOn}
            toSui={!claimedOn && relayedTo === "sui"}
            options={pickerOptions.map((o) => o.id)}
            onSwitch={onToChange}
            header={
              <>
                {sourcePicker}
                {destinationPicker}
              </>
            }
            {...(onBusyChange ? { onBusyChange } : {})}
          />
        </SendBody>
      </>
    );
  }

  const delivered = shownDelivery?.status === "known" && shownDelivery.state === "delivered";
  // Circle has signed the burn: delivering it, or (after the grace period) waiting to be claimed.
  const signed =
    shownDelivery?.status === "known" &&
    (shownDelivery.state === "forwarding" || shownDelivery.state === "claimable");
  const payLabel = !address
    ? "Connect an EVM wallet"
    : !onSource
      ? switching
        ? `Switching to ${source.name}…`
        : `Switch wallet to ${source.name}`
      : submitting
        ? (step ?? "Working…")
        : `Pay ${amount !== null ? formatUsdc6(amount) : amountInput.trim()} USDC`;

  // Shown on the send screen and again on review, where the transfer is signed.
  const notices = (
    <>
      {/* After a send the balance re-reads lower (the burn spent it) while the amount stays, so
          the shortfall must not show under the receipt. */}
      {!txHash && short && balance !== null && amount !== null && (
        <Notice tone="alarm" title="Not enough USDC" className="mt-5">
          This wallet holds <span className="tabular">{formatUsdc6(balance)}</span> USDC on{" "}
          {source.name}
          {source.id === "arc" ? (
            <>
              , of which <span className="tabular">{formatUsdc6(spendable ?? 0n)}</span> can be sent
              once gas is kept back
            </>
          ) : null}
          . This transfer needs <span className="tabular">{formatUsdc6(amount)}</span>.
        </Notice>
      )}

      {submitError && <ErrorNotice error={submitError} className="mt-5" />}

      {!txHash && health?.status === "down" && (
        <Notice
          tone="alarm"
          title={`Circle is not delivering to ${dest.name} right now`}
          className="mt-5"
        >
          <p>{health.reasons[0]}</p>
          <p className="mt-1.5 text-bone/35">
            Bridging is paused so your USDC is not burned into a transfer nobody can complete. This
            page checks again every minute.
          </p>
        </Notice>
      )}
      {!txHash && health?.status === "degraded" && (
        <p className="-mt-2 mb-4 text-[0.75rem] leading-relaxed text-bone/40">
          {health.reasons[0]}. You can still bridge.
        </p>
      )}
    </>
  );

  return (
    <>
      <h2 id="bridge-heading" className="sr-only">
        Bridge USDC from {source.name} to {dest.name}
      </h2>

      {/* The From and To tiles show the route when the send screen gives them. */}
      {to === undefined && (
        <>
          <div className="px-5 py-5 sm:px-6">
            <RouteTrack
              from={source.id}
              to={destId}
              active={submitting}
              fromDetail={
                address ? (
                  <span className="tabular font-mono">
                    {address.slice(0, 6)}…{address.slice(-4)}
                  </span>
                ) : (
                  "No wallet connected"
                )
              }
              toDetail={recipientCheck.ok ? "Address checks out" : "Native USDC"}
            />
          </div>

          <StripeRule />
        </>
      )}

      <SendBody>
        {txHash && sent && reverted ? (
          <div className="xs-screen">
            <h1 className="screen-title">Not sent</h1>
            <div className="xs-plate">
              <Notice tone="alarm" title={`${source.name} reverted the transfer`}>
                The transaction was mined and failed, so nothing was burned and your USDC has not
                left your wallet. The gas for it was spent.
                <p className="tabular mt-2 break-all font-mono text-[0.75rem] text-bone/40">
                  {txHash}
                </p>
              </Notice>
              <button type="button" className="second mt-3" onClick={startAgain}>
                Start again
              </button>
            </div>
          </div>
        ) : txHash && sent && delivered ? (
          <DonePass
            from={source.id}
            to={sent.destination.id}
            address={sent.recipient}
            got={{ label: "They got about", amount: formatUsdc6(sent.paid - sent.fee) }}
            paid={`${formatUsdc6(sent.paid)} USDC`}
            fees={`${formatUsdc6(sent.fee)} USDC`}
            date={today()}
            onAgain={startAgain}
            share={{
              text: `USDC sent from ${source.name} to ${sent.destination.name} with Xebra.`,
              url: explorerTxUrl(source, txHash),
            }}
            details={[
              <a key="burn" href={explorerTxUrl(source, txHash)} target="_blank" rel="noreferrer">
                {source.name} transaction {txHash.slice(0, 6)}…{txHash.slice(-4)}
              </a>,
              ...(shownDelivery?.status === "known" && shownDelivery.forwardTxHash
                ? [
                    <a
                      key="mint"
                      href={sent.destination.explorerTxUrl(shownDelivery.forwardTxHash)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {sent.destination.name} transaction {shownDelivery.forwardTxHash.slice(0, 6)}…
                      {shownDelivery.forwardTxHash.slice(-4)}
                    </a>,
                  ]
                : []),
            ]}
          />
        ) : txHash && sent ? (
          <MovingScreen
            lede={`${receiptRoute?.eta ?? ""} Circle moves it to ${sent.destination.name}. Nothing for you to do.`.trim()}
            steps={["You approve", `Leaves ${source.name}`, CHECK_STEP, "They get it"]}
            done={
              signed
                ? 3
                : confirmed ||
                    (shownDelivery?.status === "known" && shownDelivery.state !== "waiting")
                  ? 2
                  : 1
            }
            nowLine={
              shownDelivery?.status === "known"
                ? shownDelivery.state === "forwarding"
                  ? `Circle is delivering to ${sent.destination.name}`
                  : shownDelivery.state === "claimable"
                    ? `${CHECK_DONE}. It needs claiming`
                    : shownDelivery.state === "failed"
                      ? `Circle could not deliver this to ${sent.destination.name}`
                      : CHECK_PENDING
                : shownDelivery?.status === "unknown"
                  ? "We cannot read Circle's status right now"
                  : CHECK_PENDING
            }
            stuck={
              <>
                {STUCK_LEAD}{" "}
                <a
                  href={
                    receiptRoute?.claimHref ??
                    `/claim?tx=${encodeURIComponent(txHash)}&src=${source.cctpDomainId}`
                  }
                >
                  claim page
                </a>
                . If you sped up or cancelled this in your wallet, look up the new transaction hash
                there.
              </>
            }
          >
            <p className="hint num mt-3 flex items-center justify-center gap-2">
              <a
                href={explorerTxUrl(source, txHash)}
                target="_blank"
                rel="noreferrer"
                className="underline underline-offset-2"
              >
                {source.name} transaction {txHash.slice(0, 6)}…{txHash.slice(-4)}
              </a>
              <CopyButton value={txHash} label="transaction hash" />
            </p>
            {/* Circle's Forwarding Service mints on these routes; nothing here takes part in it. */}
            <LeaveLine>
              Safe to close this tab: Circle delivers it without this page. To check on it later,
              look up the transaction above on the claim page.
            </LeaveLine>
            {shownDelivery &&
              (shownDelivery.status === "unknown" ||
                shownDelivery.state === "failed" ||
                shownDelivery.state === "claimable") && (
                <DeliveryStatus
                  delivery={shownDelivery}
                  txHash={txHash}
                  destination={sent.destination}
                  {...(receiptRoute ? { route: receiptRoute } : {})}
                />
              )}
            {pollError && !stalled && (
              <Notice tone="alarm" title={pollError} className="mt-3">
                We can&rsquo;t reach the status service right now. Your transfer is not affected;
                check {sent.destination.name} for the USDC, or try again shortly.
              </Notice>
            )}
            {stalled && (
              <Notice tone="info" title="Still waiting for delivery" className="mt-3">
                <p>
                  {shownDelivery?.status === "known" && shownDelivery.state === "forwarding"
                    ? `Circle is delivering to ${sent.destination.name}.`
                    : `${CHECK_PENDING}.`}
                </p>
                <p className="mt-1.5">
                  You can track or complete the transfer on the{" "}
                  <a
                    href={
                      receiptRoute?.claimHref ??
                      `/claim?tx=${encodeURIComponent(txHash)}&src=${source.cctpDomainId}`
                    }
                    className="underline underline-offset-2 hover:text-bone"
                  >
                    claim page
                  </a>
                  . If you sped up or cancelled this in your wallet, look up the new transaction
                  hash on the claim page.
                </p>
              </Notice>
            )}
          </MovingScreen>
        ) : reviewing ? (
          <ReviewScreen
            from={source.id}
            to={destId}
            address={recipientInput.trim()}
            rows={
              plan?.ok && amount !== null
                ? [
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
                      ? [{ label: "Fast transfer", value: `− ${formatUsdc6(plan.speedFee)} USDC` }]
                      : []),
                    ...(plan.xebraFee > 0n
                      ? [{ label: "Xebra fee", value: `− ${formatUsdc6(plan.xebraFee)} USDC` }]
                      : []),
                  ]
                : []
            }
            receive={{ amount: plan?.ok ? formatUsdc6(plan.received) : null }}
            after={[
              {
                label: "Network fee",
                value: `A little ${source.nativeCurrency.symbol}, in your wallet`,
                wrap: true,
              },
              {
                label: "Usually takes",
                value: chosenSpeed === "fast" ? "under a minute" : source.standardEta,
              },
            ]}
            result={
              quoteError
                ? { tone: "no", title: "Could not price this transfer", text: quoteError }
                : plan?.ok
                  ? {
                      tone: "info",
                      title: "Ready to send",
                      text: `Circle moves it to ${dest.name}.`,
                    }
                  : undefined
            }
            payLabel={payLabel}
            onPay={!address ? connect : onSource ? bridge : switchChain}
            onBack={() => setReviewing(false)}
            busy={submitting}
            payDisabled={Boolean(address) && (onSource ? !ready : switching)}
          >
            {address && onSource && !submitting && (
              <p className="hint">Two prompts in your wallet: an approval, then the transfer.</p>
            )}
            {notices}
          </ReviewScreen>
        ) : (
          <>
            {sourcePicker}

            <AmountField
              id="amount"
              value={amountInput}
              onChange={(v) => {
                setAmountInput(v);
                setSubmitError(null);
              }}
              error={amountShown.shown}
              onBlur={amountShown.onBlur}
              balance={
                balance !== null
                  ? {
                      text: formatUsdc6(balance),
                      onMax: maxInput !== null ? () => setAmountInput(maxInput) : undefined,
                    }
                  : undefined
              }
              hint={
                balance !== null && source.id === "arc"
                  ? `Arc pays gas in USDC, so ${formatUsdc6(ARC_GAS_RESERVE_UNITS)} is kept back.`
                  : undefined
              }
            />

            {destinationPicker}

            <AddressField
              id="destination"
              label={`Their ${dest.name} address`}
              value={recipientInput}
              onChange={(v) => {
                setRecipientInput(v);
                setSubmitError(null);
              }}
              placeholder={dest.evm ? "0x…" : "Recipient wallet"}
              disabled={busy}
              receiver={{
                to: destId,
                from: source.id,
                options: pickerOptions.map((o) => o.id),
                error: recipientCheck.error ?? null,
                ok: recipientCheck.ok && !recipientUnverified,
                onSwitch: onToChange,
              }}
            >
              {!dest.evm && (
                <SolanaReceiveLine
                  resolving={resolving}
                  recipient={solanaRecipient}
                  valid={recipientCheck.ok}
                />
              )}

              <UseMyWallet
                family={dest.evm ? "evm" : "solana"}
                connection={dest.evm ? connections.evm : connections.solana}
                disabled={busy}
                onUse={setRecipientInput}
                onConnect={openWallets}
              />
            </AddressField>

            {fastOffered && (
              <div className="mb-5 mt-6">
                <PickerLabel>Speed</PickerLabel>
                <SpeedPicker
                  value={speed}
                  onChange={setSpeed}
                  disabled={busy}
                  fastDetail={`Under a minute · ${fastFee !== null ? `+${formatUsdc6(fastFee)} USDC` : "small extra fee"}`}
                  standardDetail={`${source.standardEta} · no extra fee`}
                />
              </div>
            )}

            <TheyGet
              value={plan?.ok ? formatUsdc6(plan.received) : null}
              pending={quoteError || amountProblem || amount === null ? "—" : "…"}
              htmlFor="amount"
            />

            {quoteError && (
              <Notice tone="alarm" title="Could not price this transfer" className="mb-5">
                {quoteError}
              </Notice>
            )}

            {notices}

            <SendCta
              disabled={Boolean(address) && (onSource ? !ready : switching)}
              onClick={!address ? connect : onSource ? () => setReviewing(true) : switchChain}
            >
              {!address
                ? "Connect wallet to continue"
                : !onSource
                  ? switching
                    ? `Switching to ${source.name}…`
                    : `Switch wallet to ${source.name}`
                  : "Continue"}
            </SendCta>
          </>
        )}
      </SendBody>
    </>
  );
}
