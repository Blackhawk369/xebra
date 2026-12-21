import AxeBuilder from "@axe-core/playwright";
import { type Page, expect, test } from "@playwright/test";
import { nativeToScVal, xdr } from "@stellar/stellar-sdk";

/**
 * Smoke and accessibility checks for `/` with no wallet connected and zero external writes.
 *
 * Runs at 320 px, 390 px, and 1280 px (configured as Playwright projects) in both light and dark
 * themes. All server/external config endpoints and read-only Soroban RPC simulation calls are
 * stubbed deterministically so CI never depends on live chain RPCs or Circle's API.
 */

const THEMES = ["light", "dark"] as const;

/**
 * Valid Soroban `get_domains` return value matching mainnet wrapper v2 (Solana domain 5 and Arc
 * domain 26 committed) so `getWrapperDomains` resolves cleanly without hitting mainnet RPC.
 */
const STUB_WRAPPER_DOMAINS_XDR = xdr.ScVal.scvVec([
  xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: nativeToScVal("account_creation", { type: "symbol" }),
      val: nativeToScVal(true, { type: "bool" }),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("domain", { type: "symbol" }),
      val: nativeToScVal(5, { type: "u32" }),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("forward", { type: "symbol" }),
      val: nativeToScVal(true, { type: "bool" }),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("max_forward_fee", { type: "symbol" }),
      val: nativeToScVal(2_500_000n, { type: "i128" }),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("max_forward_fee_new_account", { type: "symbol" }),
      val: nativeToScVal(4_500_000n, { type: "i128" }),
    }),
  ]),
  xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: nativeToScVal("account_creation", { type: "symbol" }),
      val: nativeToScVal(false, { type: "bool" }),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("domain", { type: "symbol" }),
      val: nativeToScVal(26, { type: "u32" }),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("forward", { type: "symbol" }),
      val: nativeToScVal(true, { type: "bool" }),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("max_forward_fee", { type: "symbol" }),
      val: nativeToScVal(1_000_000n, { type: "i128" }),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("max_forward_fee_new_account", { type: "symbol" }),
      val: nativeToScVal(0n, { type: "i128" }),
    }),
  ]),
]).toXDR("base64");

async function stubReadOnlyApis(page: Page, theme: (typeof THEMES)[number]) {
  await page.addInitScript((chosenTheme: string) => {
    window.localStorage.setItem("xebra-theme", chosenTheme);
    document.documentElement.dataset.theme = chosenTheme;
  }, theme);

  // Refuse any non-localhost external calls by default so smoke tests make zero live writes.
  // Registered first because Playwright evaluates routes in reverse registration order (LIFO).
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (route) => route.abort());

  // Stub read-only Soroban RPC `simulateTransaction` for `get_domains`.
  await page.route(/^https:\/\/mainnet\.sorobanrpc\.com\/?/, async (route) => {
    const postData = route.request().postDataJSON() as { id?: unknown; method?: string } | null;
    if (postData?.method !== "simulateTransaction") {
      await route.abort();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: postData.id ?? 1,
        result: {
          latestLedger: 1000,
          transactionData: "",
          minResourceFee: "100",
          results: [{ xdr: STUB_WRAPPER_DOMAINS_XDR, auth: [] }],
          cost: { cpuInsns: "0", memBytes: "0" },
          events: [],
        },
      }),
    });
  });

  await page.route("**/api/circle-health*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "ok",
        reasons: [],
        checkedAt: "2026-12-18T00:00:00.000Z",
      }),
    }),
  );

  await page.route("**/api/aptos/config*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ enabled: false }),
    }),
  );

  await page.route("**/api/sui-stellar/config*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ enabled: false }),
    }),
  );

  await page.route("**/api/solana-source/config*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ enabled: false }),
    }),
  );

  await page.route("**/api/hyperliquid/config*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ enabled: false }),
    }),
  );

  await page.route("**/api/transfers-record*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ updatedAt: "2026-12-18T00:00:00.000Z", transfers: [] }),
    }),
  );
}

for (const theme of THEMES) {
  test.describe(`home page (${theme} theme)`, () => {
    test.beforeEach(async ({ page }) => {
      await stubReadOnlyApis(page, theme);
      const res = await page.goto("/", { waitUntil: "networkidle" });
      expect(res?.ok(), `/ answered ${res?.status()}`).toBe(true);
      await page.evaluate((chosenTheme) => {
        document.documentElement.dataset.theme = chosenTheme;
      }, theme);
      // Wait for the dynamically loaded send form to mount before checking layout or a11y.
      await expect(
        page.getByRole("button", { name: /^connect wallet to continue$/i }).first(),
      ).toBeVisible();
    });

    test("has no horizontal overflow", async ({ page }) => {
      const { scrollWidth, clientWidth, offenders } = await page.evaluate(() => {
        const root = document.documentElement;
        const width = root.clientWidth;
        const offenders = [...document.body.querySelectorAll<HTMLElement>("*")]
          .filter((el) => el.getBoundingClientRect().right > width + 1)
          .filter((el) => !el.closest("pre, [data-overflow-allowed]"))
          .slice(0, 5)
          .map((el) => {
            const cls = typeof el.className === "string" ? el.className.split(" ")[0] : "";
            return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""} (right edge ${Math.round(el.getBoundingClientRect().right)}px)`;
          });
        return { scrollWidth: root.scrollWidth, clientWidth: width, offenders };
      });
      expect(
        scrollWidth,
        `page is ${scrollWidth}px wide in a ${clientWidth}px viewport; widest: ${offenders.join(", ")}`,
      ).toBeLessThanOrEqual(clientWidth);
    });

    test("has no WCAG 2.2 AA axe violations", async ({ page }, testInfo) => {
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();

      await testInfo.attach(`axe-home-${theme}.json`, {
        body: JSON.stringify(results.violations, null, 2),
        contentType: "application/json",
      });

      const summary = results.violations.map(
        (v) =>
          `${v.impact ?? "unknown"}: ${v.id} — ${v.help} (${v.nodes.length} node(s)) ${v.helpUrl}`,
      );
      expect(summary, summary.join("\n")).toEqual([]);
    });

    test("keeps Continue visible without scrolling at 390x844", async ({ page }) => {
      const viewport = page.viewportSize();
      test.skip(!viewport || viewport.width !== 390, "Applies to 390x844 mobile viewport");

      // Stubbed APIs must leave the live send screen clean with no unavailable-rail alarm banners.
      await expect(page.getByText("Bridging is not available yet")).toHaveCount(0);
      await expect(page.getByText(/we could not read the bridge contract/i)).toHaveCount(0);

      // With no wallet connected, the primary Continue CTA renders as "Connect wallet to continue".
      const cta = page.getByRole("button", { name: /^connect wallet to continue$/i }).first();
      await expect(cta).toBeVisible();
      const scrollY = await page.evaluate(() => window.scrollY);
      expect(scrollY).toBe(0);
      const box = await cta.boundingBox();
      expect(box, "Primary CTA bounding box must exist").not.toBeNull();
      if (box && viewport) {
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
      }
    });
  });
}
