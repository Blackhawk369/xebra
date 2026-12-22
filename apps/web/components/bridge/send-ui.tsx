"use client";

/**
 * The send screen's parts, as signed off in reports/standout/mockups/f.html. Every send form
 * (Stellar, EVM, Solana, Aptos, Hyperliquid, Sui) draws its screen from these, so they look and
 * read the same; each form keeps its own signing and tracking. Styles: app/send-ui.css (`.xs`).
 *
 * Nothing here invents a figure: a slot with no real value (a balance, a saved name, "sent
 * before") is left out, never filled with an example.
 */

import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useReducer,
  useRef,
  useState,
} from "react";
import { friendlyAddressError, receiverRefusal } from "../../lib/address-family";
import { coinDisplay } from "../../lib/coins";
import { formatShortDate } from "../../lib/format-locale";
import { canReadClipboard, readPastedAddress } from "../../lib/paste-address";
import { looksLikePaymentLink, readPaymentLink } from "../../lib/payment-link";
import { addressGroups, shortFigure, splitFigure } from "../../lib/send-format";
import { memoOf } from "../../lib/stellar-memo";
import { useFlash } from "../../lib/use-flash";
import { Announce } from "../ui/announce";
import { CHAIN_NAMES, type Chain, ChainGlyph } from "./chain-glyph";
import { CHECK_STEP } from "./progress-words";
import {
  AutoTo,
  NewAddressNote,
  type ReceiverInfo,
  SaveReceiver,
  SavedChips,
  SendHold,
  StellarMemo,
  SwitchChain,
  forgetLinkNotes,
  keepLinkNotes,
  linkNotesFor,
  rememberLinkMemo,
  useEchoReceiver,
  useMismatch,
  useSavedReceiver,
} from "./send-receiver";

/* Icons are functions, not module-level elements, so importing this file runs no JSX. */
const Clock = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="8" />
    <path d="M12 8v4l2.5 2" />
  </svg>
);

const Tick = () => (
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
);

/** A wallet, for a receiver with no saved name (the mockup's `WALLET`). */
const WalletIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="3.5" y="6" width="17" height="13" rx="3" />
    <path d="M3.5 10h17M15.5 14.5h1.5" />
  </svg>
);

/** Whether a part of the form holds Next (`SendHold`). */
const SendHeld = createContext(false);

/** The screen root: wraps a form's body so the send-screen styles apply. */
export function SendBody({ children }: { children: ReactNode }) {
  const [held, setHeld] = useState<readonly string[]>([]);
  const hold = useCallback((part: string, on: boolean) => {
    setHeld((cur) => {
      const has = cur.includes(part);
      if (on === has) return cur;
      return on ? [...cur, part] : cur.filter((p) => p !== part);
    });
  }, []);
  return (
    <SendHold.Provider value={hold}>
      <SendHeld.Provider value={held.length > 0}>
        <div className="xs xs-body">{children}</div>
      </SendHeld.Provider>
    </SendHold.Provider>
  );
}

/** A coin's own logo from `lib/coins.ts`, or its initial when there is no logo for it. */
export function CoinLogo({ coin = "USDC" }: { coin?: string | undefined }) {
  const logo = coinDisplay(coin)?.logoPath;
  if (logo) return <img className="lg" src={logo} alt="" width={22} height={22} />;
  return (
    <span className="lg lg-initial" aria-hidden="true">
      {coin.trim().charAt(0).toUpperCase()}
    </span>
  );
}

export function ChainLogo({ chain }: { chain: string }) {
  return <ChainGlyph chain={chain as Chain} className="lg" />;
}

export const chainName = (c: string): string => CHAIN_NAMES[c as Chain] ?? c;

/** "You send": the amount, with the coin it is in. */
export function AmountField({
  id,
  label = "You send",
  value,
  onChange,
  onBlur,
  coin = "USDC",
  error,
  hint,
  balance,
  disabled,
}: {
  id: string;
  label?: string | undefined;
  value: string;
  onChange: (v: string) => void;
  onBlur?: (() => void) | undefined;
  coin?: string | undefined;
  /** Shown under the field, and marks it. */
  error?: ReactNode | undefined;
  /** A quiet line under the field (a limit, say) when there is no error. */
  hint?: ReactNode | undefined;
  /** A real balance read from the wallet, with Max. Omit when not read. */
  balance?: { text: string; onMax?: (() => void) | undefined } | undefined;
  disabled?: boolean | undefined;
}) {
  const errId = `${id}-err`;
  return (
    <div className="field">
      <div className="lab">
        <label htmlFor={id} id={`${id}-lab`}>
          {label}
        </label>
        {balance && (
          <p className="bal">
            <span>
              Balance <span className="num">{balance.text}</span>
              {balance.onMax ? " ·" : ""}
            </span>
            {balance.onMax && (
              <button type="button" onClick={balance.onMax} disabled={disabled}>
                Max
              </button>
            )}
          </p>
        )}
      </div>
      <div className={`well amt${error ? " bad" : ""}`}>
        <input
          id={id}
          name="amount"
          className="num"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          value={value}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errId : undefined}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
        />
        <span className="cpick still">
          <CoinLogo coin={coin} />
          <span>{coin}</span>
        </span>
      </div>
      {error ? (
        <p className="err" id={errId} role="alert">
          {error}
        </p>
      ) : (
        hint && <p className="hint">{hint}</p>
      )}
    </div>
  );
}

/** Groups an address in fours for reading. Spacing only: no character is added. */
export function Grouped({ value }: { value: string }) {
  return (
    <>
      {addressGroups(value).map((g, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the groups are positional
        <span key={i}>{g}</span>
      ))}
    </>
  );
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue?: string }>>;
}

interface BarcodeDetectorCtor {
  new (opts?: { formats?: string[] }): BarcodeDetectorLike;
}

/**
 * True only when the browser has `BarcodeDetector`, camera access (`getUserMedia`), and a coarse
 * pointer (phone/tablet). Desktop webcams are out of scope, so the button stays hidden there.
 */
export function supportsQrScan(
  win: Pick<Window, "matchMedia"> & { BarcodeDetector?: BarcodeDetectorCtor } = typeof window !==
  "undefined"
    ? (window as Window & { BarcodeDetector?: BarcodeDetectorCtor })
    : ({} as Window & { BarcodeDetector?: BarcodeDetectorCtor }),
  nav: { mediaDevices?: { getUserMedia?: unknown } } = typeof navigator !== "undefined"
    ? navigator
    : {},
): boolean {
  if (typeof win.BarcodeDetector !== "function") return false;
  if (typeof nav.mediaDevices?.getUserMedia !== "function") return false;
  if (typeof win.matchMedia !== "function") return false;
  return win.matchMedia("(pointer: coarse)").matches;
}

/** Plain-language explanation when the camera cannot be opened. */
export function cameraErrorMessage(err: unknown): string {
  const name = err instanceof Error ? err.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Camera access was blocked. Allow camera permission in your browser settings to scan a QR code.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No camera was found on this device.";
  }
  if (name === "NotReadableError") {
    return "The camera is already in use by another app. Close it and try again.";
  }
  return "Could not open the camera. You can still paste the address instead.";
}

/** Stops every track on a camera MediaStream so the camera indicator turns off immediately. */
export function stopCameraStream(stream: { getTracks(): Array<{ stop(): void }> } | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) track.stop();
}

/** Known only in the browser, so the first render matches the server's. */
function useQrScanSupported(): boolean {
  const [supported, setSupported] = useState(false);
  useEffect(() => setSupported(supportsQrScan()), []);
  return supported;
}

function QrScanButton({
  onScan,
  disabled,
}: {
  onScan: (address: string) => void;
  disabled?: boolean | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sheet = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // The form passes a new `onScan` on each render; the camera must not restart for that.
  const scanned = useRef(onScan);
  useEffect(() => {
    scanned.current = onScan;
  });

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let rafId = 0;

    const start = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (cancelled) {
          stopCameraStream(stream);
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play();
        }
        const Ctor = (window as Window & { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
        if (!Ctor) return;
        const detector = new Ctor({ formats: ["qr_code"] });
        const tick = async () => {
          if (cancelled || !videoRef.current) return;
          try {
            const codes = await detector.detect(videoRef.current);
            const hit = codes.find((c) => c.rawValue)?.rawValue;
            if (hit) {
              scanned.current(hit);
              sheet.current?.close();
              return;
            }
          } catch {
            // Keep scanning on transient frame errors.
          }
          if (!cancelled) rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      } catch (err) {
        if (!cancelled) setCamError(cameraErrorMessage(err));
      }
    };

    void start();
    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      stopCameraStream(streamRef.current);
      streamRef.current = null;
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        className="sm"
        disabled={disabled}
        onClick={() => {
          setCamError(null);
          setOpen(true);
          sheet.current?.showModal();
        }}
      >
        Scan QR
      </button>
      {/* Closing it, by the button or Escape, stops the camera. */}
      <dialog
        ref={sheet}
        className="xs-sheet"
        aria-labelledby={titleId}
        onClose={() => {
          setOpen(false);
          setCamError(null);
        }}
      >
        <div className="sh">
          <h2 id={titleId}>Scan address QR</h2>
          <button type="button" className="sm" onClick={() => sheet.current?.close()}>
            Close
          </button>
        </div>
        {camError ? (
          <p className="err" role="alert">
            {camError}
          </p>
        ) : (
          open && <video ref={videoRef} playsInline muted className="qr-video" />
        )}
      </dialog>
    </>
  );
}

/**
 * The receiver's address: the whole of it, read in fours when not being edited. Given `receiver`,
 * it also carries what the mockup puts around it: saved names on the label's line, the form's
 * error (or "This looks like a Solana address" with a switch), and the "New address" caution.
 */
export function AddressField({
  id,
  label,
  value,
  onChange,
  placeholder,
  invalid,
  describedBy,
  aside,
  disabled,
  receiver,
  children,
}: {
  id: string;
  label: ReactNode;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string | undefined;
  invalid?: boolean | undefined;
  describedBy?: string | undefined;
  /** Sits on the label's line: saved receivers, or a "use my wallet" link. */
  aside?: ReactNode | undefined;
  disabled?: boolean | undefined;
  receiver?: ReceiverInfo | undefined;
  /** Lines under the field: checks, errors, the memo link. */
  children?: ReactNode | undefined;
}) {
  const canScan = useQrScanSupported();
  const [editing, setEditing] = useState(false);
  // Known only in the browser, so the first render matches the server's and the button comes after.
  const [canPaste, setCanPaste] = useState(false);
  const [pasteNote, setPasteNote] = useState<string | null>(null);
  useEffect(() => setCanPaste(canReadClipboard(navigator)), []);
  const area = useRef<HTMLTextAreaElement>(null);
  // Whatever changes the field (typing, a saved name, Paste) makes an old refusal stale and may
  // wrap the address onto another line, which typing alone would not have made the field grow for.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `value` is the trigger, not an input
  useEffect(() => {
    setPasteNote(null);
    const t = area.current;
    if (t) {
      t.style.height = "auto";
      t.style.height = `${t.scrollHeight}px`;
    }
  }, [value]);
  // Why the last pasted payment link was refused, shown while the field it emptied stays empty.
  const [refusedLink, setRefusedLink] = useState<string | null>(null);
  // The same address pasted from another link changes no value, but its notes may differ.
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const read = value.trim() !== "" && !editing;
  /** Typed, picked from the saved names, or pasted: it all lands here, so the same checks run. */
  const change = (text: string) => {
    setPasteNote(null);
    if (looksLikePaymentLink(text)) {
      // A pasted link gives its recipient, never its amount: the notes say the rest.
      const r = readPaymentLink(text.replace(/\s+/g, ""));
      if (!r.ok) {
        // The old address must not stay ready to send after a link that was not taken.
        forgetLinkNotes();
        setRefusedLink(r.error);
        // The field grew to fit the link while it was in it.
        if (area.current) area.current.style.height = "auto";
        onChange("");
        return;
      }
      if (r.memo) rememberLinkMemo(r.address, r.memo.base, r.memo.id);
      keepLinkNotes(r.address, r.notes);
      setRefusedLink(null);
      redraw();
      onChange(r.address);
      return;
    }
    forgetLinkNotes();
    setRefusedLink(null);
    onChange(text.replace(/\s+/g, ""));
  };
  const paste = async () => {
    const pasted = await readPastedAddress(navigator);
    if (pasted.ok) change(pasted.text);
    else setPasteNote(pasted.message);
  };
  const mismatch = useMismatch(value, receiver);
  const saved = useSavedReceiver(receiver?.to ?? "", value);
  useEchoReceiver(receiver?.to, value);
  const refusal = receiver ? receiverRefusal(value, receiver.to) : null;
  const refused = value.trim() === "" ? refusedLink : null;
  const linkNotes = linkNotesFor(value.trim());
  const error =
    refused ??
    refusal ??
    mismatch?.text ??
    (receiver?.error ? friendlyAddressError(receiver.error, chainName(receiver.to)) : null);
  const errId = `${id}-error`;
  const bad = invalid || Boolean(error);
  const chips = receiver ? (
    <SavedChips to={receiver.to} value={value} onPick={onChange} disabled={disabled} />
  ) : null;
  return (
    <div className="field">
      <div className="lab">
        <label htmlFor={id}>{label}</label>
        {(aside || chips || canScan) && (
          <div className="lab-aside">
            {chips}
            {canScan && <QrScanButton onScan={change} disabled={disabled} />}
            {aside}
          </div>
        )}
      </div>
      <div className={`well addr${bad ? " bad" : ""}`}>
        <div className={`stack${read ? " read" : ""}`}>
          <textarea
            ref={area}
            id={id}
            name="recipient"
            rows={1}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={value}
            placeholder={placeholder}
            disabled={disabled}
            aria-invalid={bad || undefined}
            aria-describedby={error ? errId : describedBy}
            onFocus={() => setEditing(true)}
            onBlur={() => setEditing(false)}
            onChange={(e) => change(e.target.value)}
            onInput={(e) => {
              const t = e.currentTarget;
              t.style.height = "auto";
              t.style.height = `${t.scrollHeight}px`;
            }}
          />
          <p className="grp" aria-hidden="true">
            <Grouped value={value.trim()} />
          </p>
        </div>
        {canPaste && (
          <button
            type="button"
            className="sm paste"
            disabled={disabled}
            onClick={() => void paste()}
          >
            Paste
          </button>
        )}
      </div>
      {pasteNote && (
        <p className="err" id={`${id}-paste`} role="alert">
          {pasteNote}
        </p>
      )}
      {error && (
        <p className="err" id={errId} role="alert">
          {error}
        </p>
      )}
      {linkNotes.length > 0 && (
        <div aria-live="polite">
          {linkNotes.map((note) => (
            <p className="hint" key={note}>
              {note}
            </p>
          ))}
        </div>
      )}
      <AutoTo address={value} receiver={receiver} disabled={disabled} />
      {receiver?.to === "stellar" && (
        <StellarMemo address={value} onChange={onChange} disabled={disabled} />
      )}
      {mismatch && receiver?.onSwitch && (
        <SwitchChain
          address={value}
          mismatch={mismatch}
          onSwitch={receiver.onSwitch}
          disabled={disabled}
        />
      )}
      {children}
      {receiver?.ok && !error && saved.ready && !saved.known && <NewAddressNote />}
    </div>
  );
}

/** "They get about": an output, not a field. `value` null while it is being worked out. */
export function TheyGet({
  label = "They get about",
  value,
  coin = "USDC",
  pending = "…",
  htmlFor,
}: {
  label?: string | undefined;
  value: string | null;
  coin?: string | undefined;
  pending?: string | undefined;
  htmlFor?: string | undefined;
}) {
  const id = useId();
  return (
    <div className="field">
      <div className="lab">
        <span id={id}>{label}</span>
      </div>
      <div className="well amt out">
        <output htmlFor={htmlFor} aria-labelledby={id} className={value === null ? "wait" : ""}>
          {value === null ? pending : shortFigure(value)}
        </output>
        <span className="cpick still">
          <CoinLogo coin={coin} />
          <span>{coin}</span>
        </span>
      </div>
    </div>
  );
}

/** The main action, sticky on phones, with the line under it. */
export function SendCta({
  children,
  onClick,
  disabled,
  busy,
  foot = "Nothing is paid yet. Xebra never holds your money.",
  stick = true,
  type = "button",
}: {
  children: ReactNode;
  onClick?: (() => void) | undefined;
  disabled?: boolean | undefined;
  busy?: boolean | undefined;
  foot?: ReactNode | false | undefined;
  stick?: boolean | undefined;
  type?: "button" | "submit" | undefined;
}) {
  const held = useContext(SendHeld);
  return (
    <>
      <button
        type={type}
        className={`primary${stick ? " cta-stick" : ""}`}
        onClick={onClick}
        disabled={disabled || held}
        aria-busy={busy || undefined}
      >
        {children}
      </button>
      {foot && <p className="foot">{foot}</p>}
    </>
  );
}

/** "24.9875" -> 24.98 with a small 75, so a long figure reads at a glance and still adds up. */
export function Figure({ value, coin = "USDC" }: { value: string; coin?: string | undefined }) {
  const parts = splitFigure(value);
  if (!parts) {
    return (
      <b>
        {value} {coin}
      </b>
    );
  }
  return (
    <b>
      {parts.whole}.{parts.head}
      {parts.tail && <small>{parts.tail}</small>} {coin}
    </b>
  );
}

export type ReviewRow = { label: ReactNode; value: ReactNode; wrap?: boolean | undefined };

/** Review: who gets it first, then what it costs, then one figure they receive. */
export function ReviewScreen({
  from,
  to,
  address,
  name,
  rows,
  receive,
  after,
  result,
  payLabel,
  onPay,
  onBack,
  busy,
  payDisabled,
  undo = "You cannot undo this after paying.",
  checks,
  children,
}: {
  from: string;
  to: string;
  address: string;
  /** A saved name for this address, if there is one. */
  name?: string | undefined;
  rows: ReviewRow[];
  receive: { label?: string | undefined; amount: string | null; coin?: string | undefined };
  /** Rows after the total: network fee, arrival time. */
  after?: ReviewRow[] | undefined;
  result?: { tone: "info" | "no"; title: ReactNode; text?: ReactNode | undefined } | undefined;
  payLabel: ReactNode;
  onPay: () => void;
  onBack?: (() => void) | undefined;
  busy?: boolean | undefined;
  payDisabled?: boolean | undefined;
  undo?: ReactNode | false | undefined;
  checks?: ReactNode[] | undefined;
  /** Errors and notices from the form, shown above the pay button. */
  children?: ReactNode | undefined;
}) {
  const short = `${address.slice(0, 4)}…${address.slice(-4)}`;
  // The exchange's memo, carried in an M... address (typed as a memo or pasted that way).
  const memo = to === "stellar" ? memoOf(address) : null;
  const saved = useSavedReceiver(to, address);
  const who = name ?? saved.name;
  // Only once this device's list has been read: before that nobody is new, only not looked up.
  const fresh = saved.ready && !saved.known;
  const checked =
    checks && fresh ? [...checks, "You have not sent to this address before."] : checks;
  return (
    <div className="xs-screen">
      {onBack && (
        <button type="button" className="back" onClick={onBack} disabled={busy}>
          Back
        </button>
      )}
      <h1 className="screen-title">Review</h1>
      <div className="xs-plate">
        <div className="payee">
          <span className="av" aria-hidden="true">
            {who ? who.slice(0, 1) : <WalletIcon />}
          </span>
          <div className="to">
            <p>
              <small>
                {who ? "To" : saved.known ? "To · sent before" : fresh ? "To · new address" : "To"}
              </small>
              <b>{who ?? short}</b>
            </p>
            <CopyAddress value={address} />
          </div>
          <p className="grp">
            <Grouped value={address} />
          </p>
          {memo && (
            <p className="memo-line">
              Memo <b>{memo}</b>
            </p>
          )}
          {fresh && <p className="caution">You have not sent here before. Check it with them.</p>}
          <p className="route">
            <span className="vh">From </span>
            <ChainLogo chain={from} />
            <span>{chainName(from)}</span>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M4 12h16M14 6l6 6-6 6" />
            </svg>
            <span className="vh">to </span>
            <ChainLogo chain={to} />
            <span>{chainName(to)}</span>
          </p>
        </div>
        <div className="tray num">
          {rows.map((r, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional
            <div key={i} className={`row${r.wrap ? " wrap" : ""}`}>
              <span>{r.label}</span>
              <span>{r.value}</span>
            </div>
          ))}
          <div className="row total">
            <span>{receive.label ?? "They get about"}</span>
            <span>
              {receive.amount === null ? (
                <b>…</b>
              ) : (
                <Figure value={receive.amount} coin={receive.coin} />
              )}
            </span>
          </div>
          {after?.map((r, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional
            <div key={i} className={`row${r.wrap ? " wrap" : ""}`}>
              <span>{r.label}</span>
              <span>{r.value}</span>
            </div>
          ))}
        </div>
        {result && (
          <output className={`result ${result.tone}`}>
            <span className="ri" aria-hidden="true">
              {result.tone === "no" ? "!" : <Clock />}
            </span>
            <div>
              <b>{result.title}</b>
              {result.text && <p>{result.text}</p>}
            </div>
          </output>
        )}
        {children}
        <div className="mt-3.5">
          <SendCta
            onClick={onPay}
            disabled={payDisabled || busy}
            busy={busy}
            foot={undo}
            stick={false}
          >
            {payLabel}
          </SendCta>
        </div>
        {checked && checked.length > 0 && (
          <details className="more">
            <summary>What we checked</summary>
            <ul>
              {checked.map((c, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: positional
                <li key={i}>{c}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}

function CopyAddress({ value }: { value: string }) {
  // Back to "Copy" after a moment, with the timer dropped if the screen goes first.
  const [said, say] = useFlash<string>();
  return (
    <>
      <button
        type="button"
        className="sm"
        aria-label={said ?? "Copy address"}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            say("Copied");
          } catch {
            say("Could not copy");
          }
        }}
      >
        {said ?? "Copy"}
      </button>
      {/* A changed label is not spoken; this is. */}
      <Announce message={said} />
    </>
  );
}

/**
 * On the way: four stripes that fill as the transfer moves, bottom to top on phones and left to
 * right on desktop; the coin sits on the stripe in progress. `done` is how many are finished.
 */
/**
 * The on-the-way screen's line about leaving the page. What it says depends on how the route
 * completes, so each form writes its own; this only keeps them looking the same as the Stellar
 * form's "Safe to close this tab" line.
 */
export function LeaveLine({ children }: { children: ReactNode }) {
  return (
    <div className="mt-3 text-center">
      <p className="mx-auto max-w-[20rem] text-xs leading-relaxed text-bone/35">{children}</p>
    </div>
  );
}

export function MovingScreen({
  title = "On the way",
  lede,
  steps = ["You approve", "It leaves", CHECK_STEP, "They get it"],
  done,
  nowLine,
  stuck,
  children,
}: {
  title?: string | undefined;
  lede?: ReactNode | undefined;
  steps?: [ReactNode, ReactNode, ReactNode, ReactNode] | undefined;
  done: 0 | 1 | 2 | 3 | 4;
  nowLine: ReactNode;
  /** What to do if it stalls: shown folded. */
  stuck?: ReactNode | undefined;
  children?: ReactNode | undefined;
}) {
  return (
    <div className="xs-screen">
      <h1 className="screen-title">{title}</h1>
      {lede && <p className="lede">{lede}</p>}
      <div className="xs-plate">
        <div className="road">
          <ol className="stripes" aria-label="Progress">
            {steps.map((s, i) => (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: positional
                key={i}
                className={`stripe${i < done ? " done" : i === done ? " now" : ""}`}
                aria-current={i === done ? "step" : undefined}
              >
                <Tick />
                <span>{s}</span>
                {i === done && (
                  <img className="walker" src="/tokens/usdc.svg" alt="" width={56} height={56} />
                )}
              </li>
            ))}
          </ol>
        </div>
        <output className="now-line">{nowLine}</output>
        {children}
        {stuck && (
          <details className="more">
            <summary>If it gets stuck</summary>
            <ul>
              <li>{stuck}</li>
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}

const Glyph = () => (
  <svg viewBox="0 14 64 42" fill="currentColor" aria-hidden="true">
    <path d="M9 53H16.88L23.14 17H18.52Z" />
    <path d="M21.71 53H29.59L30.58 17H25.97Z" />
    <path d="M34.41 53H42.29L38.03 17H33.42Z" />
    <path d="M47.12 53H55L45.48 17H40.86Z" />
  </svg>
);

/**
 * What Share sends, said before it is sent: a short message and a link to the transfer. The link
 * is a page that shows the amount and the receiver's address, so it is not for every group chat.
 */
const SHARE_SENDS = "a short message and a link that shows the amount and the receiver's address";
export const SHARE_NOTE = `Share sends ${SHARE_SENDS}.`;
/** The button's name while it says "Share": it starts with the word on it. */
export const SHARE_NAME = `Share: sends ${SHARE_SENDS}`;

/**
 * The Share button's words and its accessible name. Idle, the name carries what Share sends; once
 * it has copied or failed, the name is just the words on the button, so that is what is announced.
 */
export function shareButton(state: "copied" | "failed" | null): {
  text: string;
  name: string | undefined;
} {
  if (state === "copied") return { text: "Copied", name: undefined };
  if (state === "failed") return { text: "Could not share", name: undefined };
  return { text: "Share", name: SHARE_NAME };
}

/** Done: the boarding pass. */
export function DonePass({
  title = "It arrived",
  from,
  to,
  address,
  got,
  paid,
  fees,
  date,
  onAgain,
  actions,
  stamp = "Arrived",
  strip,
  share,
  details,
}: {
  title?: string | undefined;
  from: string;
  /** Empty when the destination is not known: the pass says so instead of guessing. */
  to: string;
  address: string;
  /** `null` leaves the big figure out, for a receipt whose record does not have it. */
  got: { label?: string | undefined; amount: string; coin?: string | undefined } | null;
  paid?: string | undefined;
  fees?: string | undefined;
  date: string;
  onAgain?: (() => void) | undefined;
  /** Replaces Send again, for a pass that is not the sender's own (a public receipt). */
  actions?: ReactNode | undefined;
  /** The rubber stamp; `null` for none. */
  stamp?: ReactNode | null | undefined;
  /** Replaces the You paid / Fees / Date strip. */
  strip?: { label: string; value: string }[] | undefined;
  /** What Share sends: the system share sheet where there is one, else the clipboard. */
  share?: { text: string; url?: string | undefined } | undefined;
  details?: ReactNode[] | undefined;
}) {
  // What Share did when it fell back to the clipboard, for a couple of seconds.
  const [shared, flashShared] = useFlash<"copied" | "failed">();
  // A name saved for this receiver on this device: the pass speaks of them by it.
  const who = useSavedReceiver(to, address).name;
  const heading = who && title === "It arrived" ? `${who} got it` : title;
  const gotLabel = got ? (got.label ?? "They got").replace(/^They\b/, who ?? "They") : "";
  const doShare = async () => {
    if (!share) return;
    const data = { text: share.text, ...(share.url ? { url: share.url } : {}) };
    try {
      if (typeof navigator.share === "function") {
        await navigator.share(data);
        return;
      }
      await navigator.clipboard.writeText(share.url ? `${share.text} ${share.url}` : share.text);
      flashShared("copied");
    } catch (e) {
      // Closing the share sheet is not a failure.
      if (e instanceof DOMException && e.name === "AbortError") return;
      flashShared("failed");
    }
  };
  return (
    <div className="xs-screen">
      <h1 className="screen-title">{heading}</h1>
      <div className="pass">
        <div className="top">
          <div className="kind">
            <span>Boarding pass</span>
            <span>
              {address
                ? `${who ? `${who} · ` : ""}${address.slice(0, 4)}…${address.slice(-4)}`
                : ""}
            </span>
          </div>
          <div className="legs">
            <div className="leg">
              <ChainLogo chain={from} />
              <b>{chainName(from)}</b>
              <small>From</small>
            </div>
            <div className="path" aria-hidden="true">
              <Glyph />
            </div>
            <div className="leg">
              {to ? <ChainLogo chain={to} /> : <span className="lg" aria-hidden="true" />}
              <b>{to ? chainName(to) : "Not recorded"}</b>
              <small>To</small>
            </div>
          </div>
          <div className="got">
            {got && (
              <>
                <small>{gotLabel}</small>
                <b>
                  <CoinLogo coin={got.coin} />
                  <span>
                    {got.amount} {got.coin ?? "USDC"}
                  </span>
                </b>
              </>
            )}
            {stamp !== null && <span className="stamp">{stamp}</span>}
          </div>
          <dl className="strip">
            {(
              strip ?? [
                { label: "You paid", value: paid ?? "—" },
                { label: "Fees", value: fees ?? "—" },
                { label: "Date", value: date },
              ]
            ).map((r) => (
              <div key={r.label}>
                <dt>{r.label}</dt>
                <dd>{r.value}</dd>
              </div>
            ))}
          </dl>
          {address && (
            <div className="to">
              <div className="to-head">
                <small>To</small>
                <CopyAddress value={address} />
              </div>
              <p className="grp">
                <Grouped value={address} />
              </p>
            </div>
          )}
          {details && details.length > 0 && (
            <ul className="links num">
              {details.map((d, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: positional
                <li key={i}>{d}</li>
              ))}
            </ul>
          )}
        </div>
        <div className="tear" />
        <div className="stub">
          <div className={share ? "two" : undefined}>
            {actions ??
              (onAgain && (
                <button type="button" className="primary" onClick={onAgain}>
                  Send again
                </button>
              ))}
            {share && (
              <button
                type="button"
                className="second"
                onClick={doShare}
                aria-label={shareButton(shared).name}
              >
                {shareButton(shared).text}
              </button>
            )}
          </div>
          {/* A changed label is not spoken; this is. Said as the button reads. */}
          {share && (
            <Announce
              message={
                shared === "copied" ? "Copied" : shared === "failed" ? "Could not share" : null
              }
            />
          )}
          {share && <p className="foot">{SHARE_NOTE}</p>}
          {/* The sender's own pass only: a public receipt (`actions`) is not theirs to save from. */}
          {!actions && address && to && <SaveReceiver to={to} address={address} />}
        </div>
      </div>
    </div>
  );
}

export const today = (locale?: string): string => formatShortDate(new Date(), locale);
