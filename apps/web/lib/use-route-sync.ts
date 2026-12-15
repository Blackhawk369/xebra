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
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const key = options.join(",");

  // biome-ignore lint/correctness/useExhaustiveDependencies: reacts to a new pick on the tile only
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!to || to === current || locked) return;
    if ((options as readonly string[]).includes(to)) applyRef.current(to as T);
  }, [to]);

  useEffect(() => {
    onToChange?.(current);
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
