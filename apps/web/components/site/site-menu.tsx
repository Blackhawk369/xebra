"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { cn } from "../ui/cn";
import { NAV_SM } from "./nav-classes";
import { ThemeSwitch } from "./theme-switch";

export type MenuItem = { href: string; label: string; note?: string };

/**
 * The menu under 860px: a plain <details>, so it opens without JavaScript. With it, the menu also
 * closes on a tap outside, on Escape, when focus leaves it and when a link in it is followed.
 * The drop sits under the whole pill (it is placed against the <nav>, not this element).
 */
export function SiteMenu({
  items,
  current,
  themer = false,
  className,
}: {
  items: readonly MenuItem[];
  current?: string | undefined;
  /** Show the System / Light / Dark row at the foot of the menu. */
  themer?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const onClick = (e: MouseEvent) => {
      if (menu.open && !menu.contains(e.target as Node)) menu.open = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !menu.open) return;
      menu.open = false;
      menu.querySelector("summary")?.focus();
    };
    const onFocusOut = (e: FocusEvent) => {
      const next = e.relatedTarget as Node | null;
      if (next && !menu.contains(next)) menu.open = false;
    };
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    menu.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
      menu.removeEventListener("focusout", onFocusOut);
    };
  }, []);
  const close = () => {
    if (ref.current) ref.current.open = false;
  };

  return (
    <details ref={ref} className={cn("site-menu", className)}>
      <summary className={cn(NAV_SM, "cursor-pointer select-none list-none gap-[9px]")}>
        <span className="site-bars" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="site-menu-open">Menu</span>
        <span className="site-menu-shut">Close</span>
      </summary>
      <div className="site-drop">
        <ul>
          {items.map((item) => (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={close}
                aria-current={current === item.href ? "page" : undefined}
              >
                {item.label}
                {item.note && <small>{item.note}</small>}
              </Link>
            </li>
          ))}
        </ul>
        {themer && (
          <div className="site-themer">
            <span>Theme</span>
            <ThemeSwitch />
          </div>
        )}
      </div>
    </details>
  );
}
