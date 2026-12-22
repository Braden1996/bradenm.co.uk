// cspell:ignore loadingdone requestfailed unthrottled
import { chromium, devices } from "@playwright/test";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startPerformanceServer } from "./performance-server.mjs";

const output = path.resolve(process.env.RENDER_OUTPUT ?? "artifacts/render");
const sampleCount = Number(process.env.RENDER_SAMPLES ?? 5);
const observationMs = 3000;
const routes = ["/", "/bookshelf"];
const profiles = {
  desktop: { viewport: { width: 1350, height: 940 }, deviceScaleFactor: 1 },
  mobile: {
    ...devices["Pixel 7"],
    viewport: { width: 412, height: 823 },
    deviceScaleFactor: 1.75,
  },
};
const metricNames = [
  "fcp",
  "lcp",
  "responseStart",
  "domContentLoaded",
  "load",
  "fontsReady",
  "cls",
];
const runs = [];
const failures = [];
if (!Number.isInteger(sampleCount) || sampleCount < 1 || sampleCount > 100) {
  throw new Error("RENDER_SAMPLES must be an integer from 1 to 100");
}

function summarize(values) {
  const sorted = values.filter(Number.isFinite).toSorted((left, right) => left - right);
  if (sorted.length !== values.length) return { median: null, p75: null };
  const middle = Math.floor(sorted.length / 2);
  return {
    median: sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2,
    p75: sorted[Math.ceil(sorted.length * 0.75) - 1],
  };
}

// Runs before page scripts. Observers do not request resources, cause layout, or create input.
function observeRender() {
  const measurement = {
    fcp: null,
    lcp: null,
    lcpElement: null,
    fontsReady: null,
    fontLoadingEvents: 0,
    cls: 0,
    shifts: [],
  };
  let windowStart = null;
  let previousShift = 0;
  let windowScore = 0;
  const observers = [];
  const observe = (type, consume) => {
    const observer = new PerformanceObserver((list) => consume(list.getEntries()));
    observer.observe({ type, buffered: true });
    observers.push({ observer, consume });
  };
  observe("paint", (entries) => {
    for (const entry of entries) {
      if (entry.name === "first-contentful-paint") measurement.fcp = entry.startTime;
    }
  });
  observe("largest-contentful-paint", (entries) => {
    for (const entry of entries) {
      measurement.lcp = entry.startTime;
      measurement.lcpElement = {
        tag: entry.element?.tagName ?? null,
        id: entry.element?.id ?? null,
        url: entry.url,
        size: entry.size,
      };
    }
  });
  observe("layout-shift", (entries) => {
    for (const entry of entries) {
      if (entry.hadRecentInput) continue;
      if (
        windowStart === null ||
        entry.startTime - previousShift >= 1000 ||
        entry.startTime - windowStart >= 5000
      ) {
        windowStart = entry.startTime;
        windowScore = 0;
      }
      windowScore += entry.value;
      previousShift = entry.startTime;
      measurement.cls = Math.max(measurement.cls, windowScore);
      measurement.shifts.push({ startTime: entry.startTime, value: entry.value });
    }
  });
  document.fonts.addEventListener("loading", () => {
    measurement.fontLoadingEvents += 1;
    measurement.fontsReady = null;
  });
  document.fonts.addEventListener("loadingdone", () => {
    measurement.fontsReady = performance.now();
  });
  window.addEventListener(
    "load",
    () => {
      if (measurement.fontsReady === null && document.fonts.status === "loaded") {
        measurement.fontsReady = performance.now();
      }
    },
    { once: true },
  );
  window.readRenderMeasurement = () => {
    for (const { observer, consume } of observers) consume(observer.takeRecords());
    const navigation = performance.getEntriesByType("navigation")[0];
    return {
      ...measurement,
      responseStart: navigation.responseStart,
      domContentLoaded: navigation.domContentLoadedEventEnd,
      load: navigation.loadEventEnd,
      fontsStatus: document.fonts.status,
      observedUntil: performance.now(),
      userAgent: navigator.userAgent,
      resources: performance.getEntriesByType("resource").map((entry) => ({
        url: entry.name,
        initiatorType: entry.initiatorType,
        startTime: entry.startTime,
        responseEnd: entry.responseEnd,
        transferSize: entry.transferSize,
      })),
    };
  };
}

async function measure(browser, baseURL, route, profile, index) {
  const context = await browser.newContext({ ...profiles[profile], serviceWorkers: "block" });
  try {
    await context.addInitScript(observeRender);
    const page = await context.newPage();
    const pageErrors = [];
    const failedRequests = [];
    const httpErrors = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));
    page.on("requestfailed", (request) => {
      failedRequests.push({ url: request.url(), error: request.failure()?.errorText });
    });
    page.on("response", (response) => {
      if (response.status() >= 400)
        httpErrors.push({ url: response.url(), status: response.status() });
    });
    const response = await page.goto(new URL(route, baseURL).href, { waitUntil: "load" });
    // Observe late paints without screenshots, tracing, scrolling, or pointer/keyboard interaction.
    await page.waitForTimeout(observationMs);
    const metrics = await page.evaluate(() => window.readRenderMeasurement());
    const run = {
      route,
      profile,
      index,
      url: page.url(),
      status: response?.status() ?? null,
      ...metrics,
      pageErrors,
      failedRequests,
      httpErrors,
    };
    runs.push(run);
    const missingMetrics = metricNames.filter((name) => !Number.isFinite(run[name]));
    if (pageErrors.length || failedRequests.length || httpErrors.length || missingMetrics.length) {
      failures.push({
        route,
        profile,
        index,
        pageErrors,
        failedRequests,
        httpErrors,
        missingMetrics,
      });
    }
    await writeFile(
      path.join(output, `${route === "/" ? "home" : "bookshelf"}-${profile}-${index}.json`),
      JSON.stringify(run, null, 2),
    );
    console.log(
      JSON.stringify({
        route,
        profile,
        index,
        ...Object.fromEntries(metricNames.map((name) => [name, run[name]])),
      }),
    );
  } finally {
    await context.close();
  }
}

await mkdir(output, { recursive: true });
const externalURL = process.env.BASE_URL;
const server = externalURL ? null : await startPerformanceServer(0);
const baseURL = externalURL ?? `http://127.0.0.1:${server.address().port}`;
const report = {
  measuredAt: new Date().toISOString(),
  baseURL,
  sampleCount,
  profiles,
  observationMs,
  environment: {
    platform: os.platform(),
    release: os.release(),
    arch: os.arch(),
    cpu: os.cpus()[0]?.model,
    cpuCount: os.cpus().length,
    memoryBytes: os.totalmem(),
    runtime: process.versions,
  },
  assumptions: [
    "Serial fresh browser contexts: browser HTTP cache and storage start empty; the browser process, OS, filesystem, and GPU caches may be warm.",
    "No network or CPU throttling. Mobile is viewport, touch, and user-agent emulation on this desktop host, not a physical mobile device.",
    externalURL
      ? "BASE_URL selects an external deployment; this report does not establish that it matches the local source or dist files."
      : "Existing dist files served over unthrottled loopback with repository headers and gzip; no build, DNS, TLS, or production network is included.",
    "LCP is the last observed candidate during three seconds after window load, without induced interaction. Later page activity is outside this sample.",
    "fontsReady is the last font loadingdone event, or window load if fonts were already loaded and no completion event was observed; observing never requests fonts or forces layout.",
    "Timings are milliseconds from navigation start; CLS uses the largest layout-shift session window. p75 uses nearest rank; median averages the middle pair for even sample counts.",
    "Sub-100ms comparisons describe individual metrics in this environment, not a guarantee for real visitors or interactive enhancement readiness.",
  ],
};
let browser;
try {
  if (!externalURL) {
    report.documentHashes = Object.fromEntries(
      await Promise.all(
        routes.map(async (route) => {
          const filename = route === "/" ? "dist/index.html" : "dist/bookshelf/index.html";
          return [
            route,
            createHash("sha256")
              .update(await readFile(filename))
              .digest("hex"),
          ];
        }),
      ),
    );
  }
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH ?? chromium.executablePath(),
  });
  report.environment.browserVersion = browser.version();
  for (const route of routes) {
    for (const profile of Object.keys(profiles)) {
      for (let index = 1; index <= sampleCount; index += 1) {
        // eslint-disable-next-line no-await-in-loop -- Serial samples avoid competing for CPU and network.
        await measure(browser, baseURL, route, profile, index);
      }
    }
  }
  report.summaries = routes.flatMap((route) =>
    Object.keys(profiles).map((profile) => {
      const selected = runs.filter((run) => run.route === route && run.profile === profile);
      const metrics = Object.fromEntries(
        metricNames.map((name) => [name, summarize(selected.map((run) => run[name]))]),
      );
      return {
        route,
        profile,
        samples: selected.length,
        metrics,
        under100ms: Object.fromEntries(
          metricNames
            .filter((name) => name !== "cls")
            .map((name) => [
              name,
              {
                median: metrics[name].median !== null && metrics[name].median < 100,
                p75: metrics[name].p75 !== null && metrics[name].p75 < 100,
              },
            ]),
        ),
      };
    }),
  );
  if (failures.length) process.exitCode = 1;
} catch (error) {
  report.error = String(error);
  process.exitCode = 1;
  console.error(error);
} finally {
  await browser?.close();
  if (server)
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  await writeFile(
    path.join(output, "summary.json"),
    JSON.stringify({ ...report, runs, failures }, null, 2),
  );
  console.log(`Render measurements: ${path.join(output, "summary.json")}`);
}
