import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";

import { chromium, type Browser } from "@playwright/test";
import lighthouse from "lighthouse";
import { userAgents } from "lighthouse/core/config/constants.js";
import { z } from "zod";

import { browserPath } from "../command-line/browser";
import { read } from "../command-line/command";
import { artifacts, siteOutput } from "../command-line/paths";
import { phoneSlowdown, timeMachine } from "./machine-speed";
import { median } from "./median";
import { startServer, stopServer } from "./serve";

const ROUTES = ["/", "/bookshelf"] as const;
const FORM_FACTORS = ["mobile", "desktop"] as const;
type Route = (typeof ROUTES)[number];
type FormFactor = (typeof FORM_FACTORS)[number];

const KIB = 1024;
const AUDITS = {
  fcp: "first-contentful-paint",
  lcp: "largest-contentful-paint",
  tbt: "total-blocking-time",
  cls: "cumulative-layout-shift",
} as const;

const METRICS = ["fcp", "lcp", "tbt", "cls", "htmlGzip", "javascriptGzip", "networkBytes"] as const;

export type Limits = Record<(typeof METRICS)[number], number>;

function limitsFor(route: Route, formFactor: FormFactor): Limits {
  const shelf = route === "/bookshelf";
  return {
    fcp: 1800,
    lcp: 2500,
    tbt: 200,
    cls: 0.02,
    htmlGzip: 100 * KIB,
    javascriptGzip: (shelf ? 350 : 35) * KIB,
    networkBytes: shelf ? 1.5 * KIB * KIB : (formFactor === "mobile" ? 500 : 600) * KIB,
  };
}

const audits = z.record(z.string(), z.object({ numericValue: z.number().optional() }));
const networkRequests = z.object({
  details: z.object({ items: z.array(z.object({ url: z.string(), resourceType: z.string().optional() })) }),
});

type Measured = Record<keyof Limits, number | null> & {
  route: Route;
  formFactor: FormFactor;
  index: number;
  score: number;
  requests: number;
  browserVersion: string;
};

/** The median of a measurement, or nothing when any run lacks it. */
function medianOf(runs: Record<keyof Limits, number | null>[], metric: keyof Limits) {
  const values = runs.map((run) => run[metric]).filter((value) => value !== null);
  return values.length === runs.length ? (median(values) ?? null) : null;
}

/** The limits a route's median run went over. A measurement that is missing counts as over. */
export function exceeded(
  runs: Record<keyof Limits, number | null>[],
  limits: Limits,
): { metric: keyof Limits; value: number | null; limit: number }[] {
  return METRICS.flatMap((metric) => {
    const value = medianOf(runs, metric);
    const limit = limits[metric];
    return value === null || value > limit ? [{ metric, value, limit }] : [];
  });
}

interface Audit {
  baseURL: string;
  debugPort: number;
  output: string;
  root: string;
  cpuSlowdownMultiplier: number;
}

async function auditRoute(audit: Audit, route: Route, formFactor: FormFactor, index: number): Promise<Measured> {
  const { baseURL, output, root } = audit;
  const mobile = formFactor === "mobile";
  const result = await lighthouse(`${baseURL}${route}`, {
    port: audit.debugPort,
    logLevel: "error",
    onlyCategories: ["performance"],
    output: "json",
    formFactor,
    emulatedUserAgent: userAgents[formFactor],
    screenEmulation: mobile
      ? { mobile: true, width: 412, height: 823, deviceScaleFactor: 1.75, disabled: false }
      : { mobile: false, width: 1350, height: 940, deviceScaleFactor: 1, disabled: false },
    throttlingMethod: "simulate",
    throttling: mobile
      ? { rttMs: 150, throughputKbps: 1638.4, cpuSlowdownMultiplier: audit.cpuSlowdownMultiplier }
      : { rttMs: 40, throughputKbps: 10240, cpuSlowdownMultiplier: 1 },
  });
  if (!result) throw new Error("Lighthouse did not return a result");
  const { lhr, artifacts: evidence } = result;
  const name = `${route === "/" ? "home" : "bookshelf"}-${formFactor}-${index}`;
  await writeFile(path.join(output, `${name}.json`), JSON.stringify(lhr, null, 2));
  // Persist the evidence Lighthouse already gathered, after the measured audit has finished.
  await writeFile(path.join(output, `${name}.trace.json`), JSON.stringify(evidence.Trace));
  await writeFile(path.join(output, `${name}.devtoolslog.json`), JSON.stringify(evidence.DevtoolsLog));
  if (lhr.runtimeError) throw new Error(JSON.stringify(lhr.runtimeError));
  const values = read(audits, lhr.audits, "Lighthouse's report");
  const network = read(networkRequests, lhr.audits["network-requests"], "Lighthouse's list of requests").details.items;
  const scripts = new Set(
    network.flatMap(({ resourceType, url }) => (resourceType === "Script" || /\.m?js(?:$|\?)/.test(url) ? [url] : [])),
  );
  const scriptSizes = await Promise.all(
    [...scripts].map(async (url) => {
      const script = new URL(url);
      if (script.origin !== baseURL) throw new Error(`Unexpected external script: ${url}`);
      return gzipSync(await readFile(path.join(root, decodeURIComponent(script.pathname)))).length;
    }),
  );
  const html = await readFile(path.join(root, route === "/" ? "index.html" : "bookshelf/index.html"));
  const value = (id: string) => values[id]?.numericValue ?? null;
  return {
    route,
    formFactor,
    index,
    score: Math.round((lhr.categories["performance"]?.score ?? 0) * 100),
    fcp: value(AUDITS.fcp),
    lcp: value(AUDITS.lcp),
    tbt: value(AUDITS.tbt),
    cls: value(AUDITS.cls),
    htmlGzip: gzipSync(html).length,
    javascriptGzip: scriptSizes.reduce((sum, size) => sum + size, 0),
    networkBytes: value("total-byte-weight"),
    requests: network.length,
    browserVersion: lhr.environment.hostUserAgent,
  };
}

function summarize(runs: Measured[], route: Route, formFactor: FormFactor) {
  const selected = runs.filter((run) => run.route === route && run.formFactor === formFactor);
  const limits = limitsFor(route, formFactor);
  const metrics = Object.fromEntries(METRICS.map((metric) => [metric, medianOf(selected, metric)]));
  const failures = exceeded(selected, limits).map(({ metric, value, limit }) => ({
    route,
    formFactor,
    metric,
    value,
    limit,
  }));
  const score = median(selected.map((run) => run.score));
  return { summary: { route, formFactor, samples: selected.length, score, metrics, limits }, failures };
}

export async function checkBudgets(input: {
  port: number;
  debugPort: number;
  output?: string | undefined;
  site?: string | undefined;
}): Promise<void> {
  const output = artifacts(input.output, "performance");
  const root = siteOutput(input.site);
  const report = path.join(output, "budgets.json");
  const runs: Measured[] = [];
  await mkdir(output, { recursive: true });
  const server = await startServer(root, input.port);
  let browser: Browser | undefined;
  let machineMs: number | undefined;
  try {
    browser = await chromium.launch({
      executablePath: browserPath(),
      args: [`--remote-debugging-port=${input.debugPort}`],
    });
    machineMs = await timeMachine(browser);
    const audit = {
      baseURL: `http://127.0.0.1:${input.port}`,
      debugPort: input.debugPort,
      output,
      root,
      cpuSlowdownMultiplier: phoneSlowdown(machineMs),
    };
    console.log(JSON.stringify({ machineMs, cpuSlowdownMultiplier: audit.cpuSlowdownMultiplier }));
    for (const route of ROUTES) {
      for (const [formFactor, index] of [
        ["mobile", 1],
        ["mobile", 2],
        ["mobile", 3],
        ["desktop", 1],
      ] as const) {
        const measured = await auditRoute(audit, route, formFactor, index);
        runs.push(measured);
        console.log(JSON.stringify(measured));
      }
    }
  } catch (error) {
    await writeFile(
      report,
      JSON.stringify({ measuredAt: new Date().toISOString(), error: String(error), machineMs, runs }, null, 2),
    );
    throw new Error(`Performance audit could not complete; inspect ${report}`, { cause: error });
  } finally {
    await browser?.close();
    await stopServer(server);
  }
  const results = ROUTES.flatMap((route) => FORM_FACTORS.map((formFactor) => summarize(runs, route, formFactor)));
  const failures = results.flatMap((result) => result.failures);
  const evidence = {
    measuredAt: new Date().toISOString(),
    lighthouseVersion: "13.4.1",
    machineMs,
    aggregation: "Median of three mobile runs; one desktop run per route. Milliseconds and bytes unless CLS.",
    summaries: results.map((result) => result.summary),
    failures,
  };
  await writeFile(report, JSON.stringify(evidence, null, 2));
  if (failures.length > 0) throw new Error(`Performance budgets exceeded: ${JSON.stringify(failures, null, 2)}`);
}
