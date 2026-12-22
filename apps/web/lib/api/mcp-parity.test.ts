import { describe, expect, it } from "vitest";
import { type Deps, buildTools } from "../mcp/tools";
import { deps, depsIntoStellarAndSui } from "./fakes";

async function run(d: Deps, name: string, args: Record<string, unknown>) {
  const tool = buildTools(d).find((t) => t.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  const r = await tool.run(args);
  return { text: r.content[0]?.text, data: r.structuredContent, error: r.isError ?? false };
}

/**
 * What the MCP tools answered before routes and quotes moved behind `lib/api/service.ts`. The
 * snapshots were written against the old code; the refactor must leave every figure unchanged.
 */
describe("MCP answers are unchanged by the service refactor", () => {
  const cases: Array<[string, Record<string, unknown>, Partial<Deps>?]> = [
    ["list_routes", {}],
    ["quote_transfer", { from: "stellar", to: "base", amount: "10" }],
    ["quote_transfer", { from: "stellar", to: "solana", amount: "1234.567891" }],
    ["quote_transfer", { from: "stellar", to: "base", amount: "1" }],
    ["quote_transfer", { from: "arc", to: "base", amount: "25.5" }],
    ["quote_transfer", { from: "arc", to: "base", amount: "0.1" }],
    ["quote_transfer", { from: "stellar", to: "monad", amount: "10" }],
    ["quote_transfer", { from: "stellar", to: "base", amount: "10" }, { circle: async () => null }],
  ];
  for (const [name, args, over] of cases) {
    it(`${name} ${JSON.stringify(args)}${over ? " (overridden deps)" : ""}`, async () => {
      expect(await run(deps(over), name, args)).toMatchSnapshot();
    });
  }
});

/**
 * The destinations the tools learned later: Stellar and Sui. These snapshots were written with the
 * change that added them, so they pin today's answers rather than an earlier release's. The last
 * test ties the tool's figures to the service's own quote for the same route, which is what `/v1`
 * answers from.
 */
describe("MCP answers into Stellar and Sui", () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ["list_routes", {}],
    ["quote_transfer", { from: "base", to: "stellar", amount: "20" }],
    ["quote_transfer", { from: "base", to: "sui", amount: "20" }],
    ["quote_transfer", { from: "base", to: "stellar", amount: "1.010101" }],
    ["quote_transfer", { from: "base", to: "stellar", amount: "0.5" }],
    ["quote_transfer", { from: "stellar", to: "sui", amount: "20" }],
  ];
  for (const [name, args] of cases) {
    it(`${name} ${JSON.stringify(args)}`, async () => {
      expect(await run(depsIntoStellarAndSui(), name, args)).toMatchSnapshot();
    });
  }

  it("quotes the same figures as the service does for the same route", async () => {
    const { createService } = await import("./service");
    const { options } = await createService(depsIntoStellarAndSui()).quoteOptions({
      from: "base",
      to: "stellar",
      amount: 20_000_000n,
    });
    const quote = options[0]?.ok ? options[0].priced.quote : null;
    const answered = await run(depsIntoStellarAndSui(), "quote_transfer", {
      from: "base",
      to: "stellar",
      amount: "20",
    });
    const shown = (answered.data as { options: Array<{ fee: string; received: string }> })
      .options[0];
    expect(shown).toEqual({ speed: "standard", fee: "0.012", received: "19.988" });
    expect(quote?.fees.total).toBe(12_000n);
    expect(quote?.recipientGets).toBe(19_988_000n);
  });
});
