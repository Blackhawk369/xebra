"use client";

import { type Quote, createXebraClient } from "@xebra/sdk";
import { type EvmChain, checkAddressOn, explorerTxUrl, formatUsdc6 } from "@xebra/sdk/core";
import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Hex } from "viem";
import { takeCarriedAddress } from "../../lib/address-family";
import { getUsdcBalance6, spendableUsdc } from "../../lib/evm-bridge";
import { ensureChain, sendTransaction, waitForReceipt } from "../../lib/evm-rpc";
import { reportError } from "../../lib/format-error";
import { unitsToInput } from "../../lib/max-amount";
import { noteArrived, noteSent } from "../../lib/my-transfers";
import {
  STELLAR_RECIPIENT_INVALID,
  STELLAR_RECIPIENT_PLACEHOLDER,
  readStellarRecipient,
  stellarRecipientHint,
} from "../../lib/stellar-recipient";
import { claimOnStellar } from "../../lib/sui-stellar/claim-client";
import { Notice } from "../ui/notice";
import { useWallets } from "../wallet/wallet-provider";
import { CHECK_PENDING, CHECK_STEP, STUCK_LEAD } from "./progress-words";
import { CopyButton } from "./receipt";
import { SuiNameStatus } from "./recipient-panels";
import {
  AddressField,
  AmountField,
  CoinLogo,
  DonePass,
  LeaveLine,
  MovingScreen,
  ReviewScreen,
  SendCta,
  TheyGet,
  today,
} from "./send-ui";
import { StellarReceiveLine, useStellarReceiveCheck } from "./stellar-receive-check";
import { useSuiRecipient } from "./use-sui-name";

/**
 * An EVM chain to where Circle does not deliver. To Stellar the burn names Circle's Stellar
 * forwarder, and Xebra's relayer completes the mint once Circle has attested it. To a chain Circle
 * does not deliver to (`to`: Injective, Morph, Pharos) the burn carries no hook, and the recipient
 * claims it at `/claim`.
 *
 * Priced and built by Xebra's own API (`/v1/quote`, `/v1/transfers`), which checks the recipient's
 * account and USDC trustline before anything is signed. The wallet signs each step in order: an
 * approval when needed, the burn, then Xebra's fee. Afterwards the page asks the relayer to finish
 * (`/api/stellar-inbound/complete`) until it has.
 */

const DECLINED = /reject|denied|cancel/i;
const SUI_ADDRESS = /^0x[0-9a-fA-F]{64}$/;
const eta = (source: EvmChain, destName: string) =>
  `Circle attests it once ${source.name} has finalised the burn (${source.standardEta}), then Xebra completes the mint on ${destName}.`;

type Delivery =
  | { kind: "waiting" }
  | { kind: "completing" }
  | { kind: "done"; hash: string | null }
  | { kind: "stuck"; message: string };

export function EvmStellarPanel({
  source,
  to = null,
  toSui = false,
  initialAmount = "5",
  initialRecipient = "",
  header,
  onBusyChange,
  options,
  onSwitch,
}: {
  source: EvmChain;
  /** Every chain this source sends to, and how to change to one, for "This looks like a … address". */
  options?: readonly string[] | undefined;
  onSwitch?: ((chain: string) => void) | undefined;
  /** A chain the recipient claims on; absent for Stellar. */
  to?: EvmChain | null;
  /** Sui instead of Stellar: Xebra's Sui relayer submits the mint, or the recipient at /claim. */
  toSui?: boolean;
  /** What a link asked to have filled in; the person still reviews and signs. */
  initialAmount?: string;
  initialRecipient?: string;
  /** The "Send from" / "Send to" controls, shown on the send screen only. */
  header?: React.ReactNode;
  onBusyChange?: (busy: boolean) => void;
}) {
  const sui = !to && toSui;
  const destId = to ? to.id : sui ? "sui" : "stellar";
  const destName = to ? to.name : sui ? "Sui" : "Stellar";
  const claimHref = (tx: string) => `/claim?tx=${tx}&src=${source.cctpDomainId}`;
  const { connections, stellarKit, open: openWallets } = useWallets();
  const stellarAddress = connections.stellar?.address ?? null;
  const [claiming, setClaiming] = useState(false);
  const wallet = connections.evm ?? null;
  const client = useMemo(
    () =>
      createXebraClient({
        baseUrl: typeof window === "undefined" ? "" : window.location.origin,
        // The route list behind a quote is read from the Stellar contract and cached; a cold read
        // can take longer than the client's usual 15 seconds.
        timeoutMs: 60_000,
      }),
    [],
  );

  const [amount, setAmount] = useState(initialAmount);
  // A link's recipient, else one the address itself carried here ("Switch to …"), else empty.
  const [recipient, setRecipient] = useState(() => initialRecipient || takeCarriedAddress(destId));
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<{ text: string; declined: boolean } | null>(null);
  const [sent, setSent] = useState<{ tx: Hex; feePaid: boolean } | null>(null);
  const [delivery, setDelivery] = useState<Delivery>({ kind: "waiting" });
  /** The review screen is open: what is about to be signed, before the wallet is asked. */
  const [reviewing, setReviewing] = useState(false);

  // A Sui recipient may be a SuiNS name; the address it points to is what gets signed.
  const suiName = useSuiRecipient(recipient, sui);
  const recipientOk = to
    ? checkAddressOn(to, recipient).ok
    : sui
      ? SUI_ADDRESS.test(suiName.address) && !/^0x0+$/.test(suiName.address)
      : readStellarRecipient(recipient) !== null;
  const amountOk = /^\d{1,12}(\.\d{1,6})?$/.test(amount.trim()) && Number(amount) > 0;

  // The wallet's USDC on the source chain, once the wallet is on it (the token is another
  // contract, or none, anywhere else). Null: not read, so no line shows.
  const [balance, setBalance] = useState<bigint | null>(null);
  const onSource = wallet?.chainId === source.chainId;
  const provider = wallet?.provider ?? null;
  const owner = wallet?.address ?? null;
  useEffect(() => {
    setBalance(null);
    if (!provider || !owner || !onSource || sent) return;
    let live = true;
    getUsdcBalance6(provider, source, owner)
      .then((b) => {
        if (live) setBalance(b);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [provider, owner, onSource, source, sent]);
  const spendable = balance === null ? null : spendableUsdc(source, balance);
  const wanted = amountOk ? Math.round(Number(amount.trim()) * 1e6) : null;
  const overBalance = spendable !== null && wanted !== null && BigInt(wanted) > spendable;
  const busy = step !== null || sent !== null;
  // Into Stellar: can the account hold USDC? Asked when the address is whole, before any signing.
  const receive = useStellarReceiveCheck(
    recipient,
    !to && !sui,
    amountOk ? Number(amount) : undefined,
  );

  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);

  // Priced as the API prices it, a moment after typing stops.
  useEffect(() => {
    setQuote(null);
    setQuoteError(null);
    if (!amountOk) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      client
        .quote({ from: source.id, to: destId, amount: amount.trim() })
        .then((q) => {
          if (!cancelled) setQuote(q);
        })
        .catch((err: unknown) => {
          if (!cancelled) setQuoteError(err instanceof Error ? err.message : String(err));
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [client, source.id, destId, amount, amountOk]);

  // After the burn: ask the relayer to finish, every 20 seconds, until it has or says it cannot.
  const asking = useRef(false);
  useEffect(() => {
    // A claimed transfer has no relayer to ask: the receipt points at /claim.
    if (!sent || to) return;
    let cancelled = false;
    const tick = async () => {
      if (asking.current) return;
      asking.current = true;
      try {
        const res = await fetch(
          sui ? "/api/stellar-sui/complete" : "/api/stellar-inbound/complete",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ src: source.cctpDomainId, tx: sent.tx }),
          },
        );
        const body = (await res.json().catch(() => ({}))) as {
          status?: string;
          hash?: string;
          reason?: string;
        };
        if (cancelled) return;
        if (res.status === 404) {
          // The relayer is switched off here: the recipient finishes it at /claim.
          setDelivery({
            kind: "stuck",
            message: `Xebra's relayer is not running here, so the mint on ${destName} is done by hand.`,
          });
          return;
        }
        if (body.status === "delivered" || (body.status === "submitted" && body.hash)) {
          setDelivery({ kind: "done", hash: body.hash ?? null });
          noteArrived(sent.tx);
        } else if (body.status === "refused" || body.status === "failed") {
          setDelivery({
            kind: "stuck",
            message: body.reason ?? "The mint could not be completed.",
          });
        } else if (body.status === "submitted") {
          setDelivery({ kind: "completing" });
        }
      } catch {
        // A dropped request is not a failed transfer; the next tick asks again.
      } finally {
        asking.current = false;
      }
    };
    void tick();
    const timer = setInterval(tick, 20_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [sent, to, sui, destName, source.cctpDomainId]);

  async function send() {
    if (!wallet?.provider || !wallet.address) {
      openWallets(["evm"]);
      return;
    }
    const provider = wallet.provider;
    const from = wallet.address;
    setError(null);
    try {
      setStep(`Switch your wallet to ${source.name}`);
      await ensureChain(provider, source);
      setStep("Preparing the transfer");
      const build = await client.createTransfer({
        from: source.id,
        to: destId,
        amount: amount.trim(),
        sender: from,
        recipient: sui ? suiName.address : recipient.trim(),
        ...(quote ? { maxTotalFee: quote.fees.total } : {}),
      });
      let burn: Hex | null = null;
      let feePaid = false;
      for (const s of build.steps) {
        if (s.tx.kind !== "evm") throw new Error("Unexpected transaction for an EVM wallet.");
        const tx = { from, to: s.tx.to, data: s.tx.data as Hex, chainId: s.tx.chainId };
        if (s.id === "approve") {
          setStep("Approve the amount in your wallet");
          const hash = await sendTransaction(provider, tx);
          setStep(`Waiting for ${source.name} to confirm the approval`);
          if ((await waitForReceipt(provider, hash, { timeoutMs: 10 * 60_000 })) !== "success") {
            throw new Error(`The approval was reverted on ${source.name}. Nothing was burned.`);
          }
        } else if (s.id === "burn") {
          setStep("Confirm the transfer in your wallet");
          burn = await sendTransaction(provider, tx);
          // From here the burn is out and cannot be recalled.
          setSent({ tx: burn, feePaid: false });
          noteSent({
            tx: burn,
            from: source.id,
            to: destId,
            sender: from,
            receiver: sui ? suiName.address : recipient.trim(),
            amount: quote ? quote.recipientGets : null,
            at: Date.now(),
            href: claimHref(burn),
          });
        } else if (s.id === "fee") {
          setStep("Confirm Xebra's fee in your wallet");
          try {
            await sendTransaction(provider, tx);
            feePaid = true;
          } catch (err) {
            console.warn("xebra fee not sent", err);
          }
        }
      }
      if (burn) setSent({ tx: burn, feePaid });
    } catch (err) {
      const text = reportError("evm to stellar failed", err);
      setError({ text, declined: DECLINED.test(text) });
    } finally {
      setStep(null);
    }
  }

  // Clears a finished transfer for a new one. The address and amount stay, so sending the same again
  // is one click. Only offered once the mint is done.
  function startOver() {
    setSent(null);
    setDelivery({ kind: "waiting" });
    setError(null);
    setReviewing(false);
  }

  const shownRecipient = sui ? suiName.address : recipient.trim();
  const txLine = (tx: string) => (
    <p className="hint num mt-3 flex items-center justify-center gap-2">
      <a
        href={explorerTxUrl(source, tx)}
        target="_blank"
        rel="noreferrer"
        className="underline underline-offset-2"
      >
        {source.name} transaction {tx.slice(0, 6)}…{tx.slice(-4)}
      </a>
      <CopyButton value={tx} label="transaction hash" />
    </p>
  );

  if (sent && to) {
    return (
      <MovingScreen
        lede={`It is checked once ${source.name} has finalised the burn (${source.standardEta}). Circle does not deliver to ${to.name}, so they claim it there, for ${to.claimCost}.`}
        steps={["You approve", `Leaves ${source.name}`, CHECK_STEP, `They claim it on ${to.name}`]}
        done={1}
        nowLine={step ?? CHECK_PENDING}
        stuck={
          <>
            {STUCK_LEAD} <a href={claimHref(sent.tx)}>claim page</a>.
          </>
        }
      >
        {txLine(sent.tx)}
        <a className="second mt-3" href={claimHref(sent.tx)}>
          Claim it on {to.name}
        </a>
        {/* No relayer runs for these routes (the effect below returns early when `to` is set). */}
        <LeaveLine>
          Safe to close this tab: nothing on this page finishes it. They claim it on {to.name} from
          the claim page whenever they are ready, with the transaction above.
        </LeaveLine>
      </MovingScreen>
    );
  }

  if (sent && delivery.kind === "done") {
    return (
      <DonePass
        from={source.id}
        to={destId}
        address={shownRecipient}
        got={{ label: "They got about", amount: quote ? quote.recipientGets : "—" }}
        paid={quote && sent.feePaid ? `${quote.amount} USDC` : "—"}
        fees={quote && sent.feePaid ? `${quote.fees.total} USDC` : "—"}
        date={today()}
        onAgain={startOver}
        share={{
          text: `USDC sent from ${source.name} to ${destName} with Xebra.`,
          url: explorerTxUrl(source, sent.tx),
        }}
        details={[
          <a key="burn" href={explorerTxUrl(source, sent.tx)} target="_blank" rel="noreferrer">
            {source.name} transaction {sent.tx.slice(0, 6)}…{sent.tx.slice(-4)}
          </a>,
          ...(delivery.hash
            ? [
                <a
                  key="mint"
                  href={`${destId === "sui" ? "https://suivision.xyz/txblock/" : "https://stellar.expert/explorer/public/tx/"}${delivery.hash}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {destName} transaction {delivery.hash.slice(0, 6)}…{delivery.hash.slice(-4)}
                </a>,
              ]
            : []),
        ]}
      />
    );
  }

  if (sent) {
    return (
      <MovingScreen
        lede={`${eta(source, destName)} Nothing for you to do.`}
        steps={["You approve", `Leaves ${source.name}`, CHECK_STEP, "They get it"]}
        done={delivery.kind === "completing" ? 3 : 1}
        nowLine={
          step ??
          (delivery.kind === "completing"
            ? `Xebra is finishing it on ${destName}`
            : delivery.kind === "stuck"
              ? "The mint needs a hand"
              : CHECK_PENDING)
        }
        stuck={
          <>
            {STUCK_LEAD} <a href={claimHref(sent.tx)}>claim page</a>.
          </>
        }
      >
        {txLine(sent.tx)}
        {delivery.kind !== "stuck" && (
          // Only this page asks Xebra's relayer to finish (the 20-second loop above); nothing
          // carries on once it is closed, but the mint can still be done by hand at /claim.
          <LeaveLine>
            Keep this tab open until it lands: this page is what asks Xebra to finish it on{" "}
            {destName}. If you close it, the USDC is not lost: finish it on the{" "}
            <a href={claimHref(sent.tx)} className="underline underline-offset-2">
              claim page
            </a>{" "}
            with your own {destName} wallet, using the transaction above.
          </LeaveLine>
        )}
        {delivery.kind === "stuck" && (
          <Notice tone="alarm" title="The mint needs a hand" className="mt-3">
            {sui
              ? `${delivery.message} The USDC is not lost: the recipient can mint it with any Sui wallet, for a little SUI gas.`
              : `${delivery.message} The USDC is not lost: anyone holding Circle's attestation can complete the mint, and you can do it from a Stellar wallet for a few hundredths of an XLM.`}
          </Notice>
        )}
        {delivery.kind === "stuck" && sui && (
          <a className="second mt-3" href={claimHref(sent.tx)}>
            Claim it on Sui
          </a>
        )}
        {delivery.kind === "stuck" && !sui && (
          <button
            type="button"
            className="primary mt-3"
            disabled={claiming}
            onClick={async () => {
              if (!stellarAddress || !stellarKit) {
                openWallets(["stellar"]);
                return;
              }
              setClaiming(true);
              try {
                const r = await claimOnStellar(stellarKit, stellarAddress, sent.tx, {
                  url: `/api/stellar-inbound/claim?src=${source.cctpDomainId}`,
                  key: "tx",
                });
                setDelivery({ kind: "done", hash: r.hash || null });
              } catch (err) {
                setDelivery({ kind: "stuck", message: reportError("stellar claim failed", err) });
              } finally {
                setClaiming(false);
              }
            }}
          >
            {stellarAddress
              ? "Complete it from your Stellar wallet"
              : "Connect a Stellar wallet to complete it"}
          </button>
        )}
      </MovingScreen>
    );
  }

  const canSend =
    amountOk && !overBalance && recipientOk && quote !== null && step === null && !receive.blocks;
  const errorNotice = error && (
    <Notice
      tone={error.declined ? "info" : "alarm"}
      title={error.declined ? "Wallet request cancelled" : "Could not send"}
      className="mt-5"
    >
      {error.text}
    </Notice>
  );

  if (reviewing) {
    return (
      <ReviewScreen
        from={source.id}
        to={destId}
        address={shownRecipient}
        name={sui && suiName.name ? suiName.name : undefined}
        rows={
          quote
            ? [
                {
                  label: "You pay",
                  value: (
                    <>
                      <CoinLogo /> {quote.amount} USDC
                    </>
                  ),
                },
                ...(Number(quote.fees.circle) > 0
                  ? [{ label: "Fast transfer", value: `− ${quote.fees.circle} USDC` }]
                  : []),
                ...(Number(quote.fees.delivery) > 0
                  ? [{ label: "Delivery fee", value: `− ${quote.fees.delivery} USDC` }]
                  : []),
                { label: "Xebra fee", value: `− ${quote.fees.xebra} USDC` },
              ]
            : []
        }
        receive={{ amount: quote ? quote.recipientGets : null }}
        after={[
          {
            label: "Network fee",
            value: `A little ${source.nativeCurrency.symbol}, in your wallet`,
            wrap: true,
          },
          ...(to
            ? [{ label: `On ${to.name}`, value: `They claim it, for ${to.claimCost}`, wrap: true }]
            : []),
        ]}
        result={
          quoteError
            ? { tone: "no", title: "Could not price this transfer", text: quoteError }
            : quote
              ? {
                  tone: "info",
                  title: "Ready to send",
                  text: to
                    ? `Circle does not deliver to ${to.name}, so they claim it there.`
                    : eta(source, destName),
                }
              : undefined
        }
        payLabel={
          !wallet ? "Connect an EVM wallet" : (step ?? `Pay ${quote?.amount ?? amount.trim()} USDC`)
        }
        onPay={send}
        onBack={() => setReviewing(false)}
        busy={step !== null}
        payDisabled={wallet ? !canSend : false}
      >
        {wallet && step === null && (
          <p className="hint">
            Your wallet asks up to three times: an approval, the transfer, then Xebra&rsquo;s fee.
          </p>
        )}
        {errorNotice}
      </ReviewScreen>
    );
  }

  return (
    <>
      {header}

      <AmountField
        id="evm-stellar-amount"
        value={amount}
        onChange={setAmount}
        error={
          amount.trim() !== "" && !amountOk
            ? "Enter an amount greater than zero, with up to 6 decimals."
            : overBalance && spendable !== null
              ? spendable === 0n
                ? `You have no USDC on ${source.name}.`
                : `You have ${formatUsdc6(spendable)} USDC. Send that or less.`
              : undefined
        }
        balance={
          spendable !== null
            ? {
                text: formatUsdc6(spendable),
                onMax: spendable > 0n ? () => setAmount(unitsToInput(spendable, 6)) : undefined,
              }
            : undefined
        }
        hint={`Xebra's fee comes out of it. At least ${to ? "0.11" : "1.02"} USDC to ${destName}.`}
        disabled={busy}
      />

      <AddressField
        id="evm-stellar-recipient"
        label={`Their ${destName} address`}
        value={recipient}
        onChange={setRecipient}
        placeholder={sui ? "0x… or name.sui" : to ? "0x…" : STELLAR_RECIPIENT_PLACEHOLDER}
        describedBy="evm-stellar-recipient-note"
        disabled={busy}
        receiver={{
          to: destId,
          from: source.id,
          options,
          error:
            recipient.trim() !== "" && !recipientOk && !suiName.name && !suiName.resolving
              ? to
                ? `That is not a valid ${to.name} address.`
                : sui
                  ? "That is not a Sui address (0x and 64 characters) or a .sui name."
                  : STELLAR_RECIPIENT_INVALID
              : null,
          ok: recipientOk && !receive.blocks,
          onSwitch,
        }}
      >
        {!(recipient.trim() !== "" && !recipientOk && !suiName.name) && (
          <p className="hint" id="evm-stellar-recipient-note">
            {to
              ? `Any ${to.name} address. Check it carefully: a CCTP transfer cannot be reversed.`
              : sui
                ? "A Sui address (0x and 64 characters) or a .sui name. Not an EVM address: a CCTP transfer cannot be reversed."
                : stellarRecipientHint(recipient)}
          </p>
        )}

        {!to && !sui && <StellarReceiveLine check={receive.check} />}

        <SuiNameStatus sui={suiName} />
        {suiName.name && recipientOk && (
          <p className="hint">
            {suiName.name} points to <span className="num break-all">{suiName.address}</span>
          </p>
        )}
      </AddressField>

      <TheyGet
        value={quote ? quote.recipientGets : null}
        pending={amountOk && !quoteError ? "…" : "—"}
        htmlFor="evm-stellar-amount"
      />

      {quoteError && amountOk && (
        <Notice tone="alarm" title="Cannot price this" className="mb-5">
          {quoteError}
        </Notice>
      )}

      {errorNotice}

      <SendCta
        disabled={wallet ? !canSend : false}
        onClick={wallet ? () => setReviewing(true) : () => openWallets(["evm"])}
      >
        {wallet ? "Continue" : "Connect wallet to continue"}
      </SendCta>
    </>
  );
}

export type EvmStellarPanelProps = React.ComponentProps<typeof EvmStellarPanel>;
