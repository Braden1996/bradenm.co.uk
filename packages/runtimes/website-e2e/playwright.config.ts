import { chromium, defineConfig, type PlaywrightTestConfig } from "@playwright/test";
import { sergeant } from "@sgt-build/playwright";

const externalPreview = process.env["BROWSER_TEST_BASE_URL"];

// CI draws WebGL without a GPU, at one or two frames a second for the full table. Frame cost is
// judged by the performance budgets, so these limits only need to catch something that is stuck.
const softwareRendered = Boolean(process.env["CI"]);

const options: PlaywrightTestConfig & Record<string, unknown> = {
  testDir: "./src",
  testMatch: "**/*.e2e.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: softwareRendered ? 120_000 : 30_000,
  expect: { timeout: softwareRendered ? 40_000 : 10_000 },
  outputDir: "artifacts/browser/results",
  reporter: [["list"], ["html", { outputFolder: "artifacts/browser/report", open: "never" }]],
  use: {
    baseURL: externalPreview ?? "http://127.0.0.1:4175",
    viewport: { width: 1350, height: 940 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: { executablePath: process.env["CHROME_PATH"] ?? chromium.executablePath() },
  },
  webServer: externalPreview
    ? []
    : {
        command: "bun cli measure serve",
        cwd: "../../..",
        url: "http://127.0.0.1:4175",
        reuseExistingServer: !process.env["CI"],
        timeout: 10000,
      },
};

// Under `sgt test`, Sergeant picks the test files and where their results go.
const config: PlaywrightTestConfig = defineConfig(sergeant(options));

export default config;
