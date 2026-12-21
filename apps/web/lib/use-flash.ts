"use client";

import { useEffect, useRef, useState } from "react";

/** How long a button keeps saying "Copied" before it goes back to what it was. */
export const FLASH_MS = 2000;

/**
 * A value that shows for a moment and then goes away: the "Copied" on a button. `show` sets it and
 * restarts the clock, so a second press does not cut the first one short. `clear` cancels the clock
 * without touching the value (what a screen leaving should do); `show` still works afterwards.
 */
export function createFlash<T>(onChange: (value: T | null) => void, ms: number = FLASH_MS) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  const show = (value: T) => {
    clear();
    onChange(value);
    timer = setTimeout(() => {
      timer = undefined;
      onChange(null);
    }, ms);
  };
  return { show, clear };
}

/** `[value, show]`: `value` is `null` until `show` is called, and again `FLASH_MS` later. */
export function useFlash<T>(ms: number = FLASH_MS): readonly [T | null, (value: T) => void] {
  const [value, setValue] = useState<T | null>(null);
  const flash = useRef<ReturnType<typeof createFlash<T>> | null>(null);
  if (flash.current === null) flash.current = createFlash<T>(setValue, ms);
  const current = flash.current;
  // A pending reset must not outlive the screen it would update.
  useEffect(() => current.clear, [current]);
  return [value, current.show];
}
