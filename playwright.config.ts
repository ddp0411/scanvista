import { defineConfig, devices } from "@playwright/test";
import { STATE } from "./tests/e2e/helpers";

/**
 * Browser tests. They use the app at E2E_URL (default http://localhost:3000).
 * With nothing running, Playwright starts `pnpm dev` itself (needs the dev DB up).
 * Live-data checks need the simulator: `pnpm simulate --key <device key>`.
 */
const baseURL = process.env.E2E_URL ?? "http://localhost:3000";

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1, // the dev server compiles pages on first use; one browser at a time keeps timings stable
  retries: 0,
  reporter: [["list"]],
  use: { baseURL, trace: "retain-on-failure", locale: "en-IN", timezoneId: "Asia/Kolkata" },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 768 }, storageState: STATE },
      dependencies: ["setup"],
    },
    { name: "phone", use: { ...devices["Pixel 7"], storageState: STATE }, dependencies: ["setup"], testMatch: /dashboard\.spec\.ts/ },
  ],
  webServer: process.env.E2E_URL
    ? undefined
    : { command: "pnpm dev", url: `${baseURL}/api/health`, reuseExistingServer: true, timeout: 180_000 },
});
