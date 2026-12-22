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

import { StrKey } from "@stellar/stellar-sdk";
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { type Mismatch, carryAddress, receiverMismatch } from "../../lib/address-family";
import { autoDestination, notePicked, pickedHere, wasPicked } from "../../lib/auto-pick";
import {
  type Beneficiary,
  MAX_NAME_LENGTH,
  familyLabel,
  familyOfChain,
  findBeneficiary,
  forFamily,
  labelOf,
  looksLikeAddress,
  shortAddress,
} from "../../lib/beneficiaries";
import { applyMemo, memoLeftBehind } from "../../lib/stellar-memo";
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
  const current = looksLikeAddress(family, value.trim())
    ? findBeneficiary(book.list, family, value.trim())
    : undefined;
  // One shape whatever is saved, so the sheet stays mounted (and open) while the last name on
  // this chain, or the last of all, is removed in it.
  const label = named.length > 0 ? "Edit" : book.list.length > 0 ? "Saved receivers" : null;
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
      <ManageReceivers disabled={disabled} label={label} />
    </div>
  );
}

/**
 * "Edit" at the end of the saved names: a sheet listing every receiver kept on this device, to
 * rename or remove. A name is saved when the field is left or Enter is pressed; a removal can be
 * undone until the sheet closes. Nothing here leaves the browser.
 */
function ManageReceivers({
  disabled,
  label,
}: {
  disabled?: boolean | undefined;
  /** The button's words; null hides it (nothing saved), keeping an open sheet open. */
  label: string | null;
}) {
  const book = useBeneficiaries();
  const sheet = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [removed, setRemoved] = useState<Beneficiary | null>(null);
  const close = () => sheet.current?.close();
  return (
    <>
      {label && (
        <button
          type="button"
          className="who edit"
          disabled={disabled}
          aria-haspopup="dialog"
          aria-label={label === "Edit" ? "Edit saved receivers" : undefined}
          onClick={() => sheet.current?.showModal()}
        >
          <b>{label}</b>
        </button>
      )}
      <dialog
        ref={sheet}
        className="xs-sheet"
        aria-labelledby={titleId}
        onClose={() => setRemoved(null)}
      >
        <div className="sh">
          <h2 id={titleId}>Saved receivers</h2>
          <button type="button" className="sm" onClick={close}>
            Close
          </button>
        </div>
        {book.list.length === 0 ? (
          <p className="rcv-none">No saved receivers on this device.</p>
        ) : (
          <ul className="rcv-list">
            {book.list.map((b) => (
              <ReceiverRow
                key={b.id}
                b={b}
                onRename={(name) => book.rename(b.id, name)}
                onRemove={() => {
                  book.remove(b.id);
                  setRemoved(b);
                }}
              />
            ))}
          </ul>
        )}
        {removed ? (
          // biome-ignore lint/a11y/useSemanticElements: a live status line, as in the mockup
          <div className="rcv-undo" role="status">
            <span>Removed {labelOf(removed)}.</span>
            <button
              type="button"
              className="sm"
              onClick={() => {
                book.restore(removed);
                setRemoved(null);
              }}
            >
              Undo
            </button>
          </div>
        ) : null}
        <p className="foot">Kept on this device only.</p>
      </dialog>
    </>
  );
}

function ReceiverRow({
  b,
  onRename,
  onRemove,
}: {
  b: Beneficiary;
  onRename: (name: string) => void;
  onRemove: () => void;
}) {
  const [typed, setTyped] = useState(b.name);
  useEffect(() => setTyped(b.name), [b.name]);
  const fieldId = useId();
  const commit = () => {
    if (typed.trim() !== b.name) onRename(typed);
  };
  return (
    <li className="rcv">
      <span className="ini" aria-hidden="true">
        {(b.name || "?").slice(0, 1)}
      </span>
      <div className="rcv-main">
        <label className="vh" htmlFor={fieldId}>
          Name for {shortAddress(b.address)}
        </label>
        <input
          id={fieldId}
          maxLength={MAX_NAME_LENGTH}
          autoComplete="off"
          placeholder="Add a name"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            }
          }}
        />
        <small>
          {familyLabel(b.family)} <span title={b.address}>{shortAddress(b.address)}</span>
        </small>
      </div>
      <button type="button" className="sm" aria-label={`Remove ${labelOf(b)}`} onClick={onRemove}>
        Remove
      </button>
    </li>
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

/**
 * To from the address (f.html, owner's rule): a whole address from another chain moves To to the
 * chain it belongs to, when that route is on, once per address. The line under the field says so
 * with a Change link that opens the To list. An address that fits no route on offer is left to the
 * plain mismatch message and its own button.
 */
export function AutoTo({
  address,
  receiver,
  disabled,
}: {
  address: string;
  receiver: ReceiverInfo | undefined;
  disabled?: boolean | undefined;
}) {
  const onSwitch = receiver?.onSwitch;
  const to = receiver?.to ?? "";
  const from = receiver?.from ?? "";
  const options = receiver?.options;
  useEffect(() => {
    if (!onSwitch || disabled || !options) return;
    const a = address.trim();
    if (!a || wasPicked(a)) return;
    const target = autoDestination(a, to, from, options);
    if (!target) return;
    notePicked(a, target);
    carryAddress(a, [target]);
    onSwitch(target);
  }, [address, to, from, options, onSwitch, disabled]);
  if (!receiver || !pickedHere(address, to)) return null;
  return (
    <p className="auto-to">
      Sending to {nameOf(to)}.{" "}
      <button
        type="button"
        className="link"
        disabled={disabled}
        onClick={() => document.getElementById("to-tile")?.click()}
      >
        Change
      </button>
    </p>
  );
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
 * A part of the form that must stop Next on its own, the memo: a memo that cannot be carried has
 * to block the transfer, and the form's own checks do not know about it. Parts report here; the
 * form's SendCta reads it (`SendBody` provides both). Without a SendBody there is no hold, and
 * such a part does not render at all.
 */
export const SendHold = createContext<((part: string, held: boolean) => void) | null>(null);

/**
 * The memos typed on this page, by the M... address each became: the field then holds the M...
 * address (what is really paid), and coming back to it (Back from review) shows the memo again.
 */
const typedMemos = new Map<string, { base: string; memo: string }>();

/** A memo that came with a pasted payment link: the address now holds it, and the box shows it. */
export function rememberLinkMemo(address: string, base: string, memo: string): void {
  typedMemos.set(address, { base, memo });
}

/**
 * What the last pasted payment link said besides its recipient. Kept outside the field: a paste can
 * switch the destination chain, which mounts a new form, and the notes must still be there.
 */
let linkNotes: { address: string; notes: string[] } | null = null;

export function keepLinkNotes(address: string, notes: string[]): void {
  linkNotes = { address, notes };
}

export function forgetLinkNotes(): void {
  linkNotes = null;
}

export function linkNotesFor(address: string): string[] {
  return linkNotes?.address === address ? linkNotes.notes : [];
}

/**
 * "Add a memo (needed for exchanges)" under a Stellar address (f.html `#memoAdd` / `#memoBox`). A
 * memo ID is carried by turning the G... address into the exchange's M... address for it; a text
 * memo cannot reach the receiver on these routes and holds Next with a plain reason
 * (`lib/stellar-memo.ts`). A memo belongs to one address: it is dropped when the address changes.
 */
export function StellarMemo({
  address,
  onChange,
  disabled,
}: {
  address: string;
  onChange: (v: string) => void;
  disabled?: boolean | undefined;
}) {
  const hold = useContext(SendHold);
  const a = address.trim();
  const typed = typedMemos.get(a);
  const base = typed?.base ?? (StrKey.isValidEd25519PublicKey(a) ? a : null);
  const [memo, setMemo] = useState(typed?.memo ?? "");
  const [open, setOpen] = useState(Boolean(typed));
  const [memoBase, setMemoBase] = useState(base);
  const fieldId = useId();
  const errId = `${fieldId}-error`;
  const field = useRef<HTMLInputElement>(null);
  // A new address (not the M... this memo made) drops the memo.
  if (base !== memoBase) {
    setMemoBase(base);
    setMemo(typed?.memo ?? "");
    setOpen(Boolean(typed));
  }
  // The field went back to the plain account from outside the box: the memo is not in it any more.
  const [seen, setSeen] = useState(a);
  if (a !== seen) {
    setSeen(a);
    if (memoLeftBehind(a, base, memo)) {
      setMemo("");
      setOpen(false);
    }
  }
  // A memo set from outside (a pasted link) is shown, not left behind a closed box.
  if (typed && typed.memo !== memo.trim()) {
    setMemo(typed.memo);
    setOpen(true);
  }
  const result = base ? applyMemo(base, memo) : null;
  const error = result && !result.ok ? result.error : null;
  useEffect(() => {
    if (!hold) return;
    hold("memo", error !== null);
  }, [hold, error]);
  useEffect(() => () => hold?.("memo", false), [hold]);
  if (!hold || !base) return null;

  const change = (text: string) => {
    setMemo(text);
    const r = applyMemo(base, text);
    if (r?.ok) {
      typedMemos.set(r.address, { base, memo: text.trim() });
      if (r.address !== a) onChange(r.address);
    } else if (a !== base) {
      // No memo, or one that cannot be carried: the field goes back to the plain account, and
      // Next stays held until the memo is fixed or cleared.
      onChange(base);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        className="memo-link"
        disabled={disabled}
        onClick={() => {
          setOpen(true);
          requestAnimationFrame(() => field.current?.focus());
        }}
      >
        Add a memo (needed for exchanges)
      </button>
    );
  }
  return (
    <div className="memo-box">
      <label htmlFor={fieldId}>Memo (needed for exchanges)</label>
      <div className={`well addr${error ? " bad" : ""}`}>
        <input
          ref={field}
          id={fieldId}
          name="memo"
          maxLength={28}
          autoComplete="off"
          spellCheck={false}
          placeholder="From the exchange"
          value={memo}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errId : undefined}
          onChange={(e) => change(e.target.value)}
        />
      </div>
      {error && (
        <p className="err" id={errId} role="alert">
          {error}
        </p>
      )}
    </div>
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
