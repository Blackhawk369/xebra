/**
 * Class strings the nav shares. Kept out of the client menu module: a server component that imports
 * a constant from a "use client" file gets a client reference, not the string.
 */

/** The small pill control the nav uses for Menu, Connect, Send and the theme flip. */
export const NAV_SM =
  "inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-full border border-line bg-field px-4 text-[0.8125rem] font-medium text-ink transition-[background-color,transform] duration-400 ease-haptic hover:bg-line active:scale-[0.98]";
