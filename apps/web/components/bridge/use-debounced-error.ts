"use client";

import { useCallback, useEffect, useState } from "react";

/** How long to wait after the last keystroke before showing a minimum or balance error. */
export const AMOUNT_ERROR_DELAY_MS = 600;

/**
 * The amount error to show under an `AmountField`. An error about the value ("too small") waits
 * until the person pauses or leaves the field, so typing "15" does not flash an alert at "1".
 * An `immediate` one (not a number) shows at once. Only what is shown waits: keep the send button
 * disabled on the error itself.
 */
export function useDebouncedAmountError(
  value: string,
  error: string | null,
  immediate: boolean,
): { shown: string | null; onBlur: () => void } {
  // The value the person has paused on or left. Typing makes it stale.
  const [settled, setSettled] = useState<string | null>(null);

  useEffect(() => {
    const id = setTimeout(() => setSettled(value), AMOUNT_ERROR_DELAY_MS);
    return () => clearTimeout(id);
  }, [value]);

  const onBlur = useCallback(() => setSettled(value), [value]);

  return { shown: immediate || settled === value ? error : null, onBlur };
}
