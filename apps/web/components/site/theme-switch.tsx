"use client";

import { useCallback, useEffect, useState } from "react";
import { cn } from "../ui/cn";

type Choice = "system" | "light" | "dark";
const KEY = "xebra-theme";
/** Fired on window when any control changes the theme, so every control on the page agrees. */
const EVENT = "xebra-theme";

const chosen = (): Choice => {
  const t = document.documentElement.dataset.theme;
  return t === "light" || t === "dark" ? t : "system";
};

function apply(c: Choice) {
  try {
    if (c === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, c);
  } catch {}
  if (c === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = c;
  window.dispatchEvent(new Event(EVENT));
}

/**
 * The person's theme choice and what is on screen now. A choice is kept in this browser only
 * (the same key app/layout.tsx reads before first paint); System follows the device.
 */
function useTheme() {
  const [choice, setChoice] = useState<Choice>("system");
  const [dark, setDark] = useState(true);
  useEffect(() => {
    const device = matchMedia("(prefers-color-scheme: dark)");
    const sync = () => {
      const c = chosen();
      setChoice(c);
      setDark(c === "dark" || (c === "system" && device.matches));
    };
    const fromOtherTab = (e: StorageEvent) => {
      if (e.key !== KEY) return;
      if (e.newValue === "light" || e.newValue === "dark") {
        document.documentElement.dataset.theme = e.newValue;
      } else delete document.documentElement.dataset.theme;
      sync();
    };
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", fromOtherTab);
    device.addEventListener("change", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", fromOtherTab);
      device.removeEventListener("change", sync);
    };
  }, []);
  const pick = useCallback((c: Choice) => apply(c), []);
  return { choice, dark, pick };
}

/** System, Light or Dark, as one quiet pill. */
export function ThemeSwitch({ className }: { className?: string }) {
  const { choice, pick } = useTheme();
  return (
    <fieldset
      className={cn(
        "m-0 inline-flex min-w-0 rounded-full border border-line p-[3px] text-[0.8125rem]",
        className,
      )}
    >
      <legend className="sr-only">Theme</legend>
      {(["system", "light", "dark"] as const).map((c) => (
        <button
          key={c}
          type="button"
          aria-pressed={choice === c}
          onClick={() => pick(c)}
          className={cn(
            "h-[34px] rounded-full border px-[13px] font-medium capitalize transition-colors duration-400 ease-haptic max-[379px]:px-2.5",
            choice === c
              ? "border-accent bg-card text-ink"
              : "border-transparent text-ink2 hover:text-ink",
          )}
        >
          {c}
        </button>
      ))}
    </fieldset>
  );
}

/** One tap between light and dark, for the written pages' nav on wide screens. */
export function ThemeFlip({ className }: { className?: string }) {
  const { dark, pick } = useTheme();
  return (
    <button
      type="button"
      onClick={() => pick(dark ? "light" : "dark")}
      aria-label={`Switch to ${dark ? "light" : "dark"} theme`}
      className={className}
    >
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        className="h-[18px] w-[18px]"
      >
        <circle cx="12" cy="12" r="8.25" />
        <path d="M12 3.75a8.25 8.25 0 0 1 0 16.5z" fill="currentColor" stroke="none" />
      </svg>
    </button>
  );
}

/** Footer groups fold on phones and always stand open from 720px up. */
export function FooterGroupsOpener() {
  useEffect(() => {
    const wide = matchMedia("(min-width: 720px)");
    const apply = () => {
      for (const d of document.querySelectorAll<HTMLDetailsElement>("footer details[data-group]")) {
        d.open = wide.matches;
      }
    };
    apply();
    wide.addEventListener("change", apply);
    return () => wide.removeEventListener("change", apply);
  }, []);
  return null;
}
