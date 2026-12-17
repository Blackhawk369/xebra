/**
 * Print every chain Xebra sends from and to right now. Read-only: nothing is built or signed.
 *
 *   npx tsx examples/routes.ts
 */
import { createXebraClient } from "@xebra/sdk";

const xebra = createXebraClient();
const { routes, complete } = await xebra.routes();

const sources = [...new Set(routes.map((r) => r.from))].sort();
const destinations = [...new Set(routes.map((r) => r.to))].sort();

console.log(`Sources (${sources.length}): ${sources.join(", ")}`);
console.log(`Destinations (${destinations.length}): ${destinations.join(", ")}`);
for (const from of sources) {
  const to = routes.filter((r) => r.from === from).map((r) => `${r.to} (${r.speeds.join("/")})`);
  console.log(`  ${from} -> ${to.join(", ")}`);
}
if (!complete) console.log("Part of the list could not be read just now; ask again shortly.");
