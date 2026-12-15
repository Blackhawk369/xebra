"use client";

import { useEffect, useRef } from "react";

/**
 * Keeps a send form's destination in step with the To tile on the send screen.
 *
 * The form stays the owner of its destination: a saved transfer coming back, or a link, can set
 * it, and the form reports it up (`onToChange`). A pick on the To tile comes down as `to` and is
 * applied only after mount (the form's first state already starts from it), only when the form
 * offers that chain, and never while a transfer is in flight (`locked`). The form also reports
 * the chains it really offers (`onOptions`), so the To list hides the ones it would refuse.
 */
export function useRouteSync<T extends string>(p: {
  to: string | undefined;
  current: T;
  options: readonly T[];
  /** False while the form is still finding out which chains it offers. */
  ready?: boolean;
  locked: boolean;
  apply: (id: T) => void;
  onToChange: ((id: string) => void) | undefined;
  onOptions: ((ids: readonly string[]) => void) | undefined;
}): void {
  const { to, current, options, ready = true, locked, apply, onToChange, onOptions } = p;
  const first = useRef(true);
  // What this form has reported and the page has not handed back yet. The page answers a report
  // a render later, so without this a link's chain and the form's default can chase each other.
  const reported = useRef<string[]>([]);
  const toRef = useRef(to);
  toRef.current = to;
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const key = options.join(",");

  // biome-ignore lint/correctness/useExhaustiveDependencies: reacts to a new pick on the tile only
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!to) return;
    const echo = takeEcho(reported.current, to);
    if (echo || to === current || locked) return;
    if ((options as readonly string[]).includes(to)) applyRef.current(to as T);
  }, [to]);

  useEffect(() => {
    if (!onToChange) return;
    // Only a change the page does not have yet comes back as an echo.
    if (current !== toRef.current) reported.current = [...reported.current, current].slice(-8);
    onToChange(current);
  }, [current, onToChange]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for `options`
  useEffect(() => {
    if (!ready) return;
    onOptions?.(options);
  }, [key, ready]);
}

/** The form's first destination: the tile's pick when the form offers it, else its own default. */
export const firstTo = <T extends string>(
  to: string | undefined,
  options: readonly T[],
  fallback: T,
): T => (to && (options as readonly string[]).includes(to) ? (to as T) : fallback);

/**
 * Whether `to`, coming down from the page, is the page handing back what the form reported
 * rather than a pick on the To tile. Drops that report and any older ones from `pending`.
 */
export function takeEcho(pending: string[], to: string): boolean {
  const i = pending.indexOf(to);
  if (i < 0) return false;
  pending.splice(0, i + 1);
  return true;
}
