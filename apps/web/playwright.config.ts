import { defineConfig, devices } from "@playwright/test";

// Home-page smoke and WCAG 2.2 AA checks for `@xebra/web`.
// Runs against the production build (`NEXT_DIST_DIR=.next-build next start`), so run
// `pnpm --filter @xebra/web build` first; CI does that in the step before.
const port = Number(process.env.WEB_E2E_PORT ?? 3211);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "width-320",
      use: { ...devices["Desktop Chrome"], viewport: { width: 320, height: 844 }, isMobile: false },
    },
    {
      name: "width-390",
      use: { ...devices["Desktop Chrome"], viewport: { width: 390, height: 844 }, isMobile: false },
    },
    {
      name: "width-1280",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
        isMobile: false,
      },
    },
  ],
  webServer: {
    command: `NEXT_DIST_DIR=.next-build pnpm exec next start -p ${port}`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
