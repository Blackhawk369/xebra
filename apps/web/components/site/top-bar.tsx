"use client";

import { type Connection, FAMILIES, FAMILY_LABEL, type Family } from "../../lib/wallets/types";
import { Badge } from "../ui/badge";
import { cn } from "../ui/cn";
import { NAV_SM } from "./nav-classes";
import { SiteMenu } from "./site-menu";
import { NAV_HEADER, NAV_PILL, NavBrand, NavLinks, SITE_MENU } from "./site-nav";

/**
 * A floating solid pill, detached from the top edge.
 *
 * Not a full-bleed bar glued to the viewport: the plate below it is the product, and a bar
 * that spans the window competes with it for the role of "the object on screen". Detached
 * and inset, the nav reads as a control that belongs to the page rather than to the browser.
 *
 * The wallet lives here, not in the plate, because connecting is not a step of a transfer —
 * it is a property of the session. Putting it inside the card made the first field of a
 * money form be "which wallet", which is the wrong first question.
 */
export function TopBar({
  connections,
  walletReady,
  network,
  onConnect,
}: {
  connections: Partial<Record<Family, Connection>>;
  walletReady: boolean;
  network: string;
  onConnect: () => void;
}) {
  const connected = FAMILIES.map((f) => connections[f]).filter((c): c is Connection => Boolean(c));
  return (
    <header className={NAV_HEADER}>
      <nav aria-label="Site" className={NAV_PILL}>
        <div className="mr-auto flex items-center gap-3 min-[860px]:mr-0">
          <NavBrand />
          {network !== "mainnet" && (
            <Badge tone="neutral" dot pulse className="hidden sm:inline-flex">
              {network}
            </Badge>
          )}
        </div>
        <NavLinks className="ml-3 mr-auto" />
        <SiteMenu items={SITE_MENU} className="min-[860px]:hidden" />

        {connected.length > 0 ? (
          <button
            type="button"
            onClick={onConnect}
            aria-label="Manage connected wallets"
            className="flex items-center gap-1.5"
          >
            {connected.map((c) => (
              <span
                key={c.family}
                title={`${FAMILY_LABEL[c.family]} · ${c.walletName} · ${c.address}`}
                className={cn(NAV_SM, "tabular gap-2 px-3.5 font-mono text-xs")}
              >
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-ok" />
                <span className="sr-only">Connected {FAMILY_LABEL[c.family]} wallet </span>
                {c.address.slice(0, 4)}…{c.address.slice(-4)}
              </span>
            ))}
          </button>
        ) : (
          <button
            type="button"
            disabled={!walletReady}
            onClick={onConnect}
            className={cn(NAV_SM, "tabular disabled:cursor-wait disabled:text-ink2")}
          >
            {walletReady ? "Connect" : "Loading"}
          </button>
        )}
      </nav>
    </header>
  );
}
