"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

export interface FilterableRoute {
  slug: string;
  from: string;
  fromName: string;
  to: string;
  toName: string;
}

/** Pure filter helper: filters routes by optional `from` and `to` network ids. */
export function filterRoutes(
  routes: readonly FilterableRoute[],
  from: string,
  to: string,
): FilterableRoute[] {
  return routes.filter((r) => (!from || r.from === from) && (!to || r.to === to));
}

export function RoutesFilter({ routes }: { routes: readonly FilterableRoute[] }) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const sources = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of routes) map.set(r.from, r.fromName);
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [routes]);

  const destinations = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of routes) map.set(r.to, r.toName);
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [routes]);

  const active = Boolean(from || to);
  const matches = useMemo(
    () => (active ? filterRoutes(routes, from, to) : []),
    [active, routes, from, to],
  );

  return (
    <section
      aria-label="Filter routes by network"
      className="mx-auto w-full max-w-3xl px-4 pt-8 sm:px-5"
    >
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-bone/70">
          From
          <select
            aria-label="Filter from network"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="border border-bone/20 bg-transparent px-3 py-1.5 text-sm text-bone"
          >
            <option value="">Any network</option>
            {sources.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-bone/70">
          To
          <select
            aria-label="Filter to network"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="border border-bone/20 bg-transparent px-3 py-1.5 text-sm text-bone"
          >
            <option value="">Any network</option>
            {destinations.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {active && (
          <button
            type="button"
            onClick={() => {
              setFrom("");
              setTo("");
            }}
            className="border border-bone/20 px-3 py-1.5 text-xs text-bone/80 hover:border-bone/50"
          >
            Clear
          </button>
        )}
      </div>
      {active && (
        <div className="mt-4 border border-bone/15 p-4 text-sm">
          {matches.length === 0 ? (
            <p className="text-bone/60">No live route matches that pair yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {matches.map((r) => (
                <li key={r.slug}>
                  <Link href={`/bridge/${r.slug}`} className="underline">
                    {r.fromName} to {r.toName}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
