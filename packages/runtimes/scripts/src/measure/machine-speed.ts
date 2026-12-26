import type { Browser } from "@playwright/test";

import { median } from "./median";

/** What {@link lookBusy} takes on the faster of GitHub's machines (Xeon 6975P-C, December 2026). */
const REFERENCE_MS = 74;
/** How much slower than the reference machine a phone is. */
const PHONE_SLOWDOWN = 4;
const SAMPLES = 8;

/**
 * Styles and lays out a page that never changes, and times it. Runs in the browser. Of what was
 * tried, this follows the time our own pages take most closely from machine to machine.
 */
function lookBusy(): number {
  const start = performance.now();
  for (let round = 0; round < 3; round += 1) {
    const root = document.createElement("div");
    root.innerHTML = Array.from(
      { length: 1500 },
      (_, index) =>
        `<p style="float:left;width:${40 + (index % 60)}px;margin:${index % 5}px">Word ${index} <b>and</b> <i>more</i></p>`,
    ).join("");
    document.body.append(root);
    for (let step = 0; step < 6; step += 1) {
      root.style.width = `${300 + step * 40}px`;
      root.getBoundingClientRect();
    }
    root.remove();
  }
  return performance.now() - start;
}

/** How long this machine takes over a fixed piece of browser work, in milliseconds. */
export async function timeMachine(browser: Browser): Promise<number> {
  const page = await browser.newPage();
  const samples: number[] = [];
  for (let sample = 0; sample < SAMPLES; sample += 1) samples.push(await page.evaluate(lookBusy));
  await page.close();
  const time = median(samples);
  if (!time) throw new Error("The browser could not time this machine");
  return time;
}

/**
 * How far Lighthouse should slow this machine down to match the same phone on every machine. A
 * slower machine is already part of the way there. Lighthouse cannot speed one up, so 1 is the least.
 */
export function phoneSlowdown(machineMs: number): number {
  return Math.max(1, (PHONE_SLOWDOWN * REFERENCE_MS) / machineMs);
}
