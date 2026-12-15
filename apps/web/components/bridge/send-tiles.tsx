"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Ends, type RouteMap, chainGroups, choose, pickable } from "../../lib/route-map";
import { usePageVisible } from "../../lib/use-page-visible";
import { CHAIN_NAMES, type Chain, ChainGlyph } from "./chain-glyph";

const NAMES = CHAIN_NAMES as Record<string, string>;
const nameOf = (k: string) => NAMES[k] ?? k;

const Chevron = () => (
  <svg viewBox="0 0 16 16" className="chev" aria-hidden="true">
    <path
      d="M4 6l4 4 4-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);
const Tick = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
    <path
      d="M5 12.5l4.5 4.5L19 7.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/**
 * From and To: two tiles that open one searchable list of every network, ordered Your money /
 * Popular / All networks A-Z. What the list offers comes from the live route map; a network that
 * cannot make the route is not listed (never greyed out). Picking the other side's network swaps
 * them when the reverse route exists.
 *
 * Between the tiles, a stream of USDC coins runs From -> To on a zebra crossing.
 */
export function SendTiles({
  map,
  ends,
  onChange,
  balances,
  disabled = false,
}: {
  map: RouteMap;
  ends: Ends;
  onChange: (next: Ends) => void;
  /** USDC held per network by the connected wallets, when known. Fills "Your money". */
  balances?: Readonly<Record<string, number>>;
  /** A transfer is being signed or shown: the route cannot change under it. */
  disabled?: boolean;
}) {
  const visible = usePageVisible();
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [side, setSide] = useState<"from" | "to" | null>(null);
  const [query, setQuery] = useState("");
  const [pop, setPop] = useState(false);

  // A new From or To starts the stream again from the source.
  const road = useRef<HTMLDivElement>(null);
  const routeKey = `${ends.from}>${ends.to}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: restart on a new route only
  useEffect(() => {
    const r = road.current;
    if (!r) return;
    r.classList.remove("flow");
    void r.offsetWidth;
    r.classList.add("flow");
  }, [routeKey]);

  const place = useCallback((which: "from" | "to") => {
    const d = dialog.current;
    if (!d) return;
    const wide = matchMedia("(min-width: 720px)").matches;
    setPop(wide);
    if (!wide) {
      d.removeAttribute("style");
      return;
    }
    const tile = document.getElementById(`${which}-tile`);
    if (!tile) return;
    let r = tile.getBoundingClientRect();
    const short = 360 - (innerHeight - r.bottom - 18);
    if (short > 0) {
      scrollBy({ top: Math.min(short, r.top - 90), behavior: "instant" });
      r = tile.getBoundingClientRect();
    }
    const left = Math.max(
      12,
      Math.min(
        which === "from" ? r.left : r.right - 320,
        document.documentElement.clientWidth - 332,
      ),
    );
    Object.assign(d.style, {
      top: `${r.bottom + 6 + scrollY}px`,
      left: `${left + scrollX}px`,
      maxHeight: `${Math.max(240, innerHeight - r.bottom - 18)}px`,
    });
  }, []);

  const open = (which: "from" | "to") => {
    setSide(which);
    setQuery("");
    const d = dialog.current;
    if (!d) return;
    if (!d.open) d.showModal();
    place(which);
    // No keyboard popping up over the list on a phone until the search field is tapped.
    if (matchMedia("(min-width: 720px)").matches) search.current?.focus({ preventScroll: true });
    else d.focus({ preventScroll: true });
  };
  const close = useCallback(() => dialog.current?.close(), []);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    const onClose = () => {
      setSide((s) => {
        if (s) document.getElementById(`${s}-tile`)?.focus({ preventScroll: true });
        return null;
      });
    };
    d.addEventListener("close", onClose);
    const onResize = () => {
      if (d.open && side) place(side);
    };
    addEventListener("resize", onResize);
    return () => {
      d.removeEventListener("close", onClose);
      removeEventListener("resize", onResize);
    };
  }, [place, side]);

  const groups = useMemo(
    () =>
      side
        ? chainGroups(pickable(map, ends, side), {
            names: NAMES,
            ...(side === "from" && balances ? { balances } : {}),
            query,
          })
        : [],
    [side, map, ends, balances, query],
  );

  const pick = (chain: string) => {
    if (!side) return;
    onChange(choose(map, ends, side, chain));
    close();
  };

  // Arrows move through the list; Enter in the search takes the first match.
  const onKey = (e: React.KeyboardEvent<HTMLDialogElement>) => {
    const rows = [...(dialog.current?.querySelectorAll<HTMLButtonElement>("[data-net]") ?? [])];
    const i = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Enter" && e.target === search.current) {
      e.preventDefault();
      if (query.trim()) rows[0]?.click();
      return;
    }
    const to =
      e.key === "ArrowDown"
        ? rows[Math.min(i + 1, rows.length - 1)]
        : e.key === "ArrowUp"
          ? i > 0
            ? rows[i - 1]
            : search.current
          : null;
    if (to) {
      e.preventDefault();
      to.focus();
    }
  };

  // A tap that starts and ends outside the list closes it.
  const downOutside = useRef(false);
  const outside = (e: React.PointerEvent | React.MouseEvent) => {
    const d = dialog.current;
    if (!d || e.target !== d) return false;
    const r = d.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  const other = side === "from" ? ends.to : ends.from;
  const tile = (which: "from" | "to") => (
    <div className="min-w-0">
      <p id={`${which}-label`} className="mb-1.5 text-sm font-medium leading-5 text-ink2">
        {which === "from" ? "From" : "To"}
      </p>
      <button
        type="button"
        id={`${which}-tile`}
        className="hop-tile"
        aria-haspopup="dialog"
        aria-expanded={side === which}
        aria-labelledby={`${which}-label ${which}-name`}
        disabled={disabled}
        onClick={() => open(which)}
      >
        <ChainGlyph
          chain={ends[which] as Chain}
          className="h-7 w-7 max-[379px]:h-[1.375rem] max-[379px]:w-[1.375rem]"
        />
        <span id={`${which}-name`} className="name">
          {nameOf(ends[which])}
        </span>
        {!disabled && <Chevron />}
      </button>
    </div>
  );

  return (
    <div className="hop">
      {tile("from")}
      <div
        ref={road}
        className={`hop-road flow${visible ? "" : " still"}`}
        aria-hidden="true"
        data-testid="coin-stream"
      >
        {[0, 1, 2, 3, 4].map((i) => (
          <i key={i} style={{ "--i": i } as React.CSSProperties}>
            <img src="/tokens/usdc.svg" alt="" width={14} height={14} draggable={false} />
          </i>
        ))}
      </div>
      {tile("to")}

      <dialog
        ref={dialog}
        className={`net-list${pop ? " pop" : ""}`}
        aria-label={side === "from" ? "Send from" : "Send to"}
        tabIndex={-1}
        onKeyDown={onKey}
        onPointerDown={(e) => {
          downOutside.current = outside(e);
        }}
        onClick={(e) => {
          if (downOutside.current && outside(e)) close();
        }}
      >
        <div className="net-head flex items-center justify-between px-2 pb-3">
          <h2 className="text-lg font-semibold">{side === "from" ? "Send from" : "Send to"}</h2>
          <button
            type="button"
            onClick={close}
            className="min-h-10 rounded-full border border-line bg-field px-4 text-sm font-medium hover:bg-line"
          >
            Close
          </button>
        </div>
        <div className="mx-1 flex flex-none items-center gap-2.5 rounded-[1.125rem] border border-line bg-field px-3.5 focus-within:border-accent">
          <svg
            viewBox="0 0 24 24"
            className="h-[18px] w-[18px] flex-none text-ink2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="6.5" />
            <path d="M16 16l4 4" />
          </svg>
          <input
            ref={search}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search networks"
            aria-label="Search networks"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="go"
            className="h-11 min-w-0 flex-1 bg-transparent text-[0.9375rem] outline-none placeholder:text-ink2"
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 pb-[calc(10px+env(safe-area-inset-bottom))]">
          {groups.length === 0 ? (
            <output className="block px-2.5 py-6 text-center text-sm text-ink2">
              No network with that name.
            </output>
          ) : (
            groups.map((g) => (
              <div key={g.title}>
                <h3 className="px-2.5 pb-1 pt-3.5 text-xs font-semibold text-ink2">{g.title}</h3>
                <ul aria-label={g.title}>
                  {g.keys.map((k) => {
                    const here = side ? ends[side] === k : false;
                    const swaps = !here && k === other;
                    return (
                      <li key={k}>
                        <button
                          type="button"
                          data-net={k}
                          aria-current={here ? "true" : undefined}
                          onClick={() => pick(k)}
                          className={`flex min-h-12 w-full items-center gap-3 rounded-xl border px-2.5 py-1.5 text-left hover:bg-field ${here ? "border-accent bg-field" : "border-transparent"}`}
                        >
                          <ChainGlyph chain={k as Chain} className="h-7 w-7" />
                          <span className="min-w-0 flex-1 font-medium leading-tight">
                            {nameOf(k)}
                            {swaps && (
                              <small className="block text-xs font-medium text-ink2">
                                Swaps with {side === "from" ? "To" : "From"}
                              </small>
                            )}
                          </span>
                          {g.title === "Your money" && balances?.[k] !== undefined && (
                            <span className="tabular whitespace-nowrap text-sm text-ink2">
                              {balances[k]?.toLocaleString("en-US", {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}{" "}
                              USDC
                            </span>
                          )}
                          <span className="w-4 flex-none text-accent">{here && <Tick />}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          )}
        </div>
      </dialog>
    </div>
  );
}
