import { describe, expect, it } from "vitest";
import { type FilterableRoute, filterRoutes } from "./routes-filter";

const ROUTES: FilterableRoute[] = [
  { slug: "base-to-sui", from: "base", fromName: "Base", to: "sui", toName: "Sui" },
  { slug: "base-to-stellar", from: "base", fromName: "Base", to: "stellar", toName: "Stellar" },
  {
    slug: "stellar-to-solana",
    from: "stellar",
    fromName: "Stellar",
    to: "solana",
    toName: "Solana",
  },
];

describe("filterRoutes", () => {
  it("filters by from, to, or both", () => {
    expect(filterRoutes(ROUTES, "base", "").map((r) => r.slug)).toEqual([
      "base-to-sui",
      "base-to-stellar",
    ]);
    expect(filterRoutes(ROUTES, "", "sui").map((r) => r.slug)).toEqual(["base-to-sui"]);
    expect(filterRoutes(ROUTES, "base", "sui").map((r) => r.slug)).toEqual(["base-to-sui"]);
    expect(filterRoutes(ROUTES, "stellar", "sui")).toEqual([]);
  });
});
