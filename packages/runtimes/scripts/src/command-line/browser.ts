import { chromium } from "@playwright/test";

import { readEnvironment } from "./environment";

export function browserPath(): string {
  return readEnvironment().CHROME_PATH ?? chromium.executablePath();
}
