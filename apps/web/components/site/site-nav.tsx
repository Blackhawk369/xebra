import Link from "next/link";
import { XebraWordmark } from "../brand/xebra-mark";
import { cn } from "../ui/cn";
import { NAV_SM } from "./nav-classes";
import { type MenuItem, SiteMenu } from "./site-menu";
import { ThemeFlip } from "./theme-switch";

/** The sticky strip the pill floats in: 10px from the top on phones, 24px (then 12px) on wider. */
export const NAV_HEADER =
  "sticky top-[10px] z-30 mx-auto mt-[10px] w-full max-w-[48rem] px-3 min-[720px]:top-3 min-[720px]:mt-6";

/** The floating nav pill: one solid card, the same on every page. */
export const NAV_PILL =
  "relative flex h-14 items-center gap-2 rounded-full border border-line bg-card pl-3.5 pr-2 shadow-[var(--shadow)]";

/** The pages in the pill on wide screens, in the order a newcomer would read them. */
export const SITE_NAV = [
  { href: "/how-it-works", label: "How it works" },
  { href: "/fees", label: "Fees" },
  { href: "/security", label: "Security" },
  { href: "/transfers", label: "Transfers" },
  { href: "/claim", label: "Claim" },
  { href: "https://docs.xebra.exchange", label: "Docs" },
] as const;

/** The same pages in the phone menu, with the way out of trouble first. */
export const SITE_MENU: readonly MenuItem[] = [
  { href: "/claim", label: "Claim a transfer", note: "Stuck?" },
  { href: "/transfers", label: "Transfers" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/fees", label: "Fees" },
  { href: "/security", label: "Security" },
  { href: "https://docs.xebra.exchange", label: "Docs" },
];

/** Mark and word, home link. The word drops under 380px so the pill keeps its buttons. */
export function NavBrand() {
  return (
    <Link href="/" aria-label="Xebra home" className="flex min-h-11 items-center rounded-xl">
      <XebraWordmark />
    </Link>
  );
}

/** The pages as a row, from 860px up; the current one is underlined in the accent. */
export function NavLinks({
  current,
  className,
}: { current?: string | undefined; className?: string }) {
  return (
    <ul className={cn("hidden list-none gap-4 min-[860px]:flex", className)}>
      {SITE_NAV.map((item) => (
        <li key={item.href}>
          <Link
            href={item.href}
            aria-current={current === item.href ? "page" : undefined}
            className={cn(
              "inline-flex min-h-10 items-center whitespace-nowrap text-[0.8125rem] font-medium transition-colors duration-400 ease-haptic",
              current === item.href
                ? "border-b-2 border-accent text-ink"
                : "text-ink2 hover:text-ink",
            )}
          >
            {item.label}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * The header on the written pages: the same floating pill as the bridge's, without the wallet
 * (nothing here signs anything). A theme flip on wide screens, the theme in the menu on phones,
 * and a solid Send back to the bridge.
 */
export function ContentHeader({ current }: { current?: string }) {
  return (
    <header className={NAV_HEADER}>
      <nav aria-label="Site" className={NAV_PILL}>
        <div className="mr-auto min-[860px]:mr-0">
          <NavBrand />
        </div>
        <NavLinks current={current} className="ml-3 mr-auto" />
        <ThemeFlip className={cn(NAV_SM, "hidden min-[860px]:inline-flex")} />
        <SiteMenu
          items={[{ href: "/", label: "Send" }, ...SITE_MENU]}
          current={current}
          themer
          className="min-[860px]:hidden"
        />
        <Link
          href="/#bridge"
          className={cn(NAV_SM, "border-ink bg-ink text-page hover:bg-[var(--chrome-hover)]")}
        >
          Send
        </Link>
      </nav>
    </header>
  );
}
