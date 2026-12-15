"use client";

/**
 * Who the money goes to, as the signed-off mockup draws it (reports/standout/mockups/f.html):
 * saved names as chips on the address label's line (`#savedBox`), the address that belongs to
 * another chain with a way to switch (`#addrSwitch`), the "New address" caution (`#newNote`), and
 * Save receiver on the boarding pass (`sheetSave`).
 *
 * Names are kept on this device only (`lib/beneficiaries.ts`); nothing here leaves the browser.
 * A saved name is a convenience, never a check: tapping one only fills the field, and the address
 * then goes through the same checks as one typed in.
 */

import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { type Mismatch, carryAddress, receiverMismatch } from "../../lib/address-family";
import {
  MAX_NAME_LENGTH,
  familyOfChain,
  findBeneficiary,
  forFamily,
  looksLikeAddress,
} from "../../lib/beneficiaries";
import { CHAIN_NAMES, type Chain } from "./chain-glyph";
import { useBeneficiaries } from "./use-beneficiaries";

const nameOf = (c: string): string => CHAIN_NAMES[c as Chain] ?? c;

/**
 * The send screen's receiver, passed up to the page around the form (its lede names them). The
 * page provides the setter; a form outside it (the /sui page) has none and nothing happens.
 */
export const ReceiverEcho = createContext<
  ((r: { to: string; address: string } | null) => void) | null
>(null);

/** The saved name for this address on this chain, and whether it was saved or sent to before. */
export function useSavedReceiver(to: string, address: string) {
  const book = useBeneficiaries();
  const family = familyOfChain(to);
  const a = address.trim();
  const row = family && looksLikeAddress(family, a) ? findBeneficiary(book.list, family, a) : null;
  return {
    book,
    family,
    name: row?.name ? row.name : undefined,
    known: row !== null && row !== undefined,
    /** Storage has been read: `known` false now means new, not "not looked yet". */
    ready: book.ready,
  };
}

/** Saved names for this chain's kind of address: one tap fills the field. */
export function SavedChips({
  to,
  value,
  onPick,
  disabled,
}: {
  to: string;
  value: string;
  onPick: (address: string) => void;
  disabled?: boolean | undefined;
}) {
  const { book, family } = useSavedReceiver(to, value);
  if (!family) return null;
  const named = forFamily(book.list, family).filter((b) => b.name !== "");
  if (named.length === 0) return null;
  const current = looksLikeAddress(family, value.trim())
    ? findBeneficiary(book.list, family, value.trim())
    : undefined;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, as in the mockup
    <div className="saved" role="group" aria-label="Saved receivers, kept on this device">
      {named.map((b) => (
        <button
          key={b.id}
          type="button"
          className="who"
          aria-pressed={current?.id === b.id}
          disabled={disabled}
          title={b.address}
          onClick={() => onPick(b.address)}
        >
          <span className="ini" aria-hidden="true">
            {b.name.slice(0, 1)}
          </span>
          <b>{b.name}</b>
        </button>
      ))}
    </div>
  );
}

/** What the receiver field needs to know beyond its text. */
export interface ReceiverInfo {
  /** The chain the money goes to. */
  to: string;
  /** The chain it leaves from. */
  from: string;
  /** Every chain this source sends to, for "Switch to …". */
  options?: readonly string[] | undefined;
  /** The form's own verdict: why the address cannot be used, if it cannot. */
  error?: string | null | undefined;
  /** The form's own verdict: whole, valid, and its receiver check passed. */
  ok?: boolean | undefined;
  /** Changes the destination. Absent where the form cannot (the /sui page). */
  onSwitch?: ((chain: string) => void) | undefined;
}

/** The mismatch for this address and route, or null. */
export function useMismatch(address: string, r: ReceiverInfo | undefined): Mismatch | null {
  if (!r) return null;
  return receiverMismatch(address, r.to, r.from, r.options ?? [], nameOf);
}

/** "Switch to Solana", or "Pick the chain" for an address several chains share. */
export function SwitchChain({
  address,
  mismatch,
  onSwitch,
  disabled,
}: {
  address: string;
  mismatch: Mismatch;
  onSwitch: (chain: string) => void;
  disabled?: boolean | undefined;
}) {
  const [one] = mismatch.choices;
  if (!one) return null;
  // An EVM address works on every EVM chain, so with only one on offer it can switch outright. A
  // Sui-or-Aptos address never does: that is the person's call.
  const direct =
    mismatch.choices.length === 1 &&
    (!mismatch.group || /^0x[0-9a-fA-F]{40}$/.test(address.trim()));
  return (
    <button
      type="button"
      className="sm addr-switch"
      disabled={disabled}
      onClick={() => {
        carryAddress(address.trim(), mismatch.choices);
        if (direct) onSwitch(one);
        else document.getElementById("to-tile")?.click();
      }}
    >
      {direct ? `Switch to ${nameOf(one)}` : "Pick the chain"}
    </button>
  );
}

/** Under the address: a valid address nobody here has sent to before. */
export function NewAddressNote() {
  return (
    <p className="caution">
      <b>New address.</b> You have not sent here before. Check it with them: a send cannot be
      undone.
    </p>
  );
}

/** Passes the receiver up to the page (its lede names them), and clears it when the field goes. */
export function useEchoReceiver(to: string | undefined, address: string): void {
  const echo = useContext(ReceiverEcho);
  useEffect(() => {
    if (!echo || to === undefined) return;
    echo({ to, address: address.trim() });
  }, [echo, to, address]);
  useEffect(() => {
    if (!echo) return;
    return () => echo(null);
  }, [echo]);
}

/**
 * Save receiver, on the boarding pass: asks for a name in a sheet, keeps it on this device, and
 * says where it will show next time. Once saved it reads "Saved as …".
 */
export function SaveReceiver({ to, address }: { to: string; address: string }) {
  const { book, family, name } = useSavedReceiver(to, address);
  const sheet = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState("");
  const [savedAs, setSavedAs] = useState<string | null>(null);
  const titleId = useId();
  if (!family || !looksLikeAddress(family, address.trim())) return null;

  const close = () => {
    sheet.current?.close();
    setSavedAs(null);
    setTyped("");
  };

  return (
    <>
      {name ? (
        <button type="button" className="second" disabled>
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
          <span>Saved as {name}</span>
        </button>
      ) : (
        <button
          type="button"
          className="second"
          onClick={() => {
            sheet.current?.showModal();
            field.current?.focus();
          }}
        >
          Save receiver
        </button>
      )}
      <dialog
        ref={sheet}
        className="xs-sheet"
        aria-labelledby={titleId}
        onClose={() => {
          setSavedAs(null);
          setTyped("");
        }}
      >
        <div className="sh">
          <h2 id={titleId}>{savedAs ? "Saved" : "Save this receiver"}</h2>
          <button type="button" className="sm" onClick={close}>
            Close
          </button>
        </div>
        {savedAs ? (
          <>
            {/* biome-ignore lint/a11y/useSemanticElements: a live status line, as in the mockup */}
            <div className="saved-ok" role="status">
              <b>{savedAs} is saved</b>
              <p>Next time, tap {savedAs} above the address.</p>
            </div>
            <button type="button" className="primary" onClick={close}>
              Done
            </button>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const n = typed.trim();
              if (!n) return;
              book.remember(family, address.trim(), n);
              setSavedAs(n);
            }}
          >
            <p className="sheet-addr">{address.trim()}</p>
            <label className="sheet-lab" htmlFor={`${titleId}-name`}>
              Name
            </label>
            <div className="well addr">
              <input
                ref={field}
                id={`${titleId}-name`}
                maxLength={MAX_NAME_LENGTH}
                autoComplete="off"
                placeholder="Their name"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
              />
            </div>
            <button className="primary" type="submit" disabled={typed.trim() === ""}>
              Save
            </button>
            <p className="foot">Saved on this device only.</p>
          </form>
        )}
      </dialog>
    </>
  );
}

/**
 * Under a Solana address, the receiver check (f.html `#checking` / `#canGet`): CCTP mints into the
 * wallet's USDC account, so whether that exists is looked up before anything is signed. A missing
 * one is a price, not a block (Circle opens it during delivery, for the higher fee shown); a
 * lookup that failed holds the transfer until it answers.
 */
export function SolanaReceiveLine({
  resolving,
  recipient,
  valid,
}: {
  resolving: boolean;
  recipient: { status: "exists" | "missing" | "unknown"; reason?: string | undefined } | null;
  valid: boolean;
}) {
  if (!valid) return null;
  return (
    <div aria-live="polite">
      {resolving || !recipient ? (
        <p className="hint">Checking address…</p>
      ) : recipient.status === "exists" ? (
        <p className="ok-line">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M5 12.5l4.5 4.5L19 7.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          Can receive USDC
        </p>
      ) : recipient.status === "missing" ? (
        <p className="hint">
          This wallet has no USDC account yet. Circle opens one as part of delivery, and the fee
          shown includes it.
        </p>
      ) : (
        <p className="err">
          We could not check this Solana address just now
          {recipient.reason ? ` (${recipient.reason})` : ""}. Sending waits until it can be checked;
          it tries again by itself.
        </p>
      )}
    </div>
  );
}
