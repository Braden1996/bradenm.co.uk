import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import os from "node:os";
import path from "node:path";

import { chromium, devices, type Browser, type BrowserContextOptions } from "@playwright/test";

import { browserPath } from "../command-line/browser";
import { artifacts, siteOutput } from "../command-line/paths";
import { observeRender, type RenderMeasurement } from "./render-probe";
import { startServer, stopServer } from "./serve";

const OBSERVATION_MS = 3000;
const ROUTES = ["/", "/bookshelf"] as const;
const PROFILES = {
  desktop: { viewport: { width: 1350, height: 940 }, deviceScaleFactor: 1 },
  mobile: { ...devices["Pixel 7"], viewport: { width: 412, height: 823 }, deviceScaleFactor: 1.75 },
} satisfies Record<string, BrowserContextOptions>;
const PROFILE_NAMES = ["desktop", "mobile"] as const;
const METRICS = ["fcp", "lcp", "responseStart", "domContentLoaded", "load", "fontsReady", "cls"] as const;

type Route = (typeof ROUTES)[number];
type Profile = (typeof PROFILE_NAMES)[number];

interface Problems {
  pageErrors: string[];
  failedRequests: { url: string; error: string | undefined }[];
  httpErrors: { url: string; status: number }[];
}

type Run = RenderMeasurement &
  Problems & { route: Route; profile: Profile; index: number; url: string; status: number | null };

/** The middle and the slow quarter of some timings, or nothing when any of them is missing. */
export function summarize(values: (number | null)[]): { median: number | null; p75: number | null } {
  const sorted = values
    .filter((value) => value !== null)
    .filter(Number.isFinite)
    .toSorted((left, right) => left - right);
  if (sorted.length !== values.length || sorted.length === 0) return { median: null, p75: null };
  const upper = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const lower = sorted[Math.ceil(sorted.length / 2) - 1] ?? 0;
  return { median: (lower + upper) / 2, p75: sorted[Math.ceil(sorted.length * 0.75) - 1] ?? null };
}

async function measure(browser: Browser, baseURL: string, route: Route, profile: Profile, index: number): Promise<Run> {
  const context = await browser.newContext({ ...PROFILES[profile], serviceWorkers: "block" });
  try {
    await context.addInitScript(observeRender);
    const page = await context.newPage();
    const problems: Problems = { pageErrors: [], failedRequests: [], httpErrors: [] };
    page.on("pageerror", (error) => problems.pageErrors.push(String(error)));
    page.on("requestfailed", (request) => {
      problems.failedRequests.push({ url: request.url(), error: request.failure()?.errorText });
    });
    page.on("response", (response) => {
      if (response.status() >= 400) problems.httpErrors.push({ url: response.url(), status: response.status() });
    });
    const response = await page.goto(new URL(route, baseURL).href, { waitUntil: "load" });
    // Observe late paints without screenshots, tracing, scrolling, or pointer/keyboard interaction.
    await page.waitForTimeout(OBSERVATION_MS);
    const metrics = await page.evaluate(() => window.readRenderMeasurement());
    return { route, profile, index, url: page.url(), status: response?.status() ?? null, ...metrics, ...problems };
  } finally {
    await context.close();
  }
}

function problemsOf(run: Run) {
  const missingMetrics = METRICS.filter((name) => !Number.isFinite(run[name]));
  const { route, profile, index, pageErrors, failedRequests, httpErrors } = run;
  const failed = [pageErrors, failedRequests, httpErrors, missingMetrics].some((list) => list.length > 0);
  return failed ? [{ route, profile, index, pageErrors, failedRequests, httpErrors, missingMetrics }] : [];
}

function isInstant(milliseconds: number | null) {
  return milliseconds !== null && milliseconds < 100;
}

function summarizeRuns(runs: Run[]) {
  return ROUTES.flatMap((route) =>
    PROFILE_NAMES.map((profile) => {
      const selected = runs.filter((run) => run.route === route && run.profile === profile);
      const summaries = METRICS.map((name) => [name, summarize(selected.map((run) => run[name]))] as const);
      return {
        route,
        profile,
        samples: selected.length,
        metrics: Object.fromEntries(summaries),
        under100ms: Object.fromEntries(
          summaries.flatMap(([name, { median, p75 }]) =>
            name === "cls" ? [] : [[name, { median: isInstant(median), p75: isInstant(p75) }]],
          ),
        ),
      };
    }),
  );
}

async function hashDocuments(root: string) {
  return Object.fromEntries(
    await Promise.all(
      ROUTES.map(async (route) => {
        const document = await readFile(path.join(root, route === "/" ? "index.html" : "bookshelf/index.html"));
        return [route, createHash("sha256").update(document).digest("hex")] as const;
      }),
    ),
  );
}

function describeSetting(baseURL: string, samples: number, external: boolean) {
  return {
    measuredAt: new Date().toISOString(),
    baseURL,
    sampleCount: samples,
    profiles: PROFILES,
    observationMs: OBSERVATION_MS,
    assumptions: [
      "Serial fresh browser contexts: browser HTTP cache and storage start empty; the browser process, OS, filesystem, and GPU caches may be warm.",
      "No network or CPU throttling. Mobile is viewport, touch, and user-agent emulation on this desktop host, not a physical mobile device.",
      external
        ? "--url selects an external deployment; this report does not establish that it matches the local source or dist files."
        : "Existing dist files served over unthrottled loopback with repository headers and gzip; no build, DNS, TLS, or production network is included.",
      "LCP is the last observed candidate during three seconds after window load, without induced interaction. Later page activity is outside this sample.",
      "fontsReady is the last font loadingdone event, or window load if fonts were already loaded and no completion event was observed; observing never requests fonts or forces layout.",
      "Timings are milliseconds from navigation start; CLS uses the largest layout-shift session window. p75 uses nearest rank; median averages the middle pair for even sample counts.",
      "Sub-100ms comparisons describe individual metrics in this environment, not a guarantee for real visitors or interactive enhancement readiness.",
    ],
  };
}

function describeMachine(browser: Browser) {
  return {
    platform: os.platform(),
    release: os.release(),
    arch: os.arch(),
    cpu: os.cpus()[0]?.model,
    cpuCount: os.cpus().length,
    memoryBytes: os.totalmem(),
    runtime: process.versions,
    browserVersion: browser.version(),
  };
}

export async function measureRender(input: {
  samples: number;
  output?: string | undefined;
  site?: string | undefined;
  url?: string | undefined;
}): Promise<void> {
  const output = artifacts(input.output, "render");
  await mkdir(output, { recursive: true });
  const root = siteOutput(input.site);
  let server: Server | undefined;
  let browser: Browser | undefined;
  const runs: Run[] = [];
  try {
    if (!input.url) server = await startServer(root, 0);
    const address = server?.address();
    const local = typeof address === "object" && address ? `http://127.0.0.1:${address.port}` : "";
    const baseURL = input.url ?? local;
    browser = await chromium.launch({ executablePath: browserPath() });
    const report = {
      ...describeSetting(baseURL, input.samples, Boolean(input.url)),
      environment: describeMachine(browser),
      ...(!input.url && { documentHashes: await hashDocuments(root) }),
    };
    for (const route of ROUTES) {
      for (const profile of PROFILE_NAMES) {
        for (let index = 1; index <= input.samples; index++) {
          const run = await measure(browser, baseURL, route, profile, index);
          runs.push(run);
          const name = `${route === "/" ? "home" : "bookshelf"}-${profile}-${index}.json`;
          await writeFile(path.join(output, name), JSON.stringify(run, null, 2));
          const metrics = Object.fromEntries(METRICS.map((metric) => [metric, run[metric]]));
          console.log(JSON.stringify({ route, profile, index, ...metrics }));
        }
      }
    }
    const failures = runs.flatMap(problemsOf);
    const summary = path.join(output, "summary.json");
    await writeFile(summary, JSON.stringify({ ...report, summaries: summarizeRuns(runs), runs, failures }, null, 2));
    console.log(`Render measurements: ${summary}`);
    if (failures.length > 0)
      throw new Error(`${failures.length} runs had errors or missing metrics; inspect ${summary}`);
  } finally {
    await browser?.close();
    if (server) await stopServer(server);
  }
}
