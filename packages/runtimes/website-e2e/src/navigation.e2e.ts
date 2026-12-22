import { expect, test } from "@playwright/test";

test("search preserves input entered before its initial controller finishes loading", async ({ page }) => {
  const { promise: requested, resolve: requestedModule } = Promise.withResolvers<void>();
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  await page.route("**/_astro/bookshelf.*.js", async (route) => {
    requestedModule();
    await released;
    await route.continue();
  });
  try {
    await page.goto("/bookshelf", { waitUntil: "domcontentloaded" });
    await requested;
    const input = page.locator("[data-search-input]");
    await input.fill("foundation");
    await expect(page.locator("[data-bookshelf-root]")).not.toHaveAttribute("data-bookshelf-initialized");
    release();
    await expect(page.locator("[data-bookshelf-root]")).toHaveAttribute("data-bookshelf-initialized", "true");
    await expect(input).toHaveValue("foundation");
    await expect(page.locator("[data-book-card]:not([hidden])")).toHaveCount(1);
    await expect(page.locator("[data-book-card]:not([hidden]) .atlas-book__caption")).toContainText("Foundation");
  } finally {
    release();
  }
});

test("prefetch and click share a request while the current room stays readable", async ({ page }) => {
  await page.goto("/");
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  let fetches = 0;
  await page.route("**/bookshelf", async (route) => {
    if (route.request().resourceType() === "fetch") {
      fetches += 1;
      await released;
    }
    await route.continue();
  });
  try {
    const link = page.getByRole("link", { name: "Bookshelf", exact: true });
    await link.hover();
    await link.click();
    await expect(page.locator("[data-room-status]")).toHaveText("Loading…");
    await expect(page.locator('[data-about-room="letter"]')).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
    release();
    await expect(page.locator("[data-about-rooms]")).toHaveAttribute("data-room", "bookshelf");
    await expect(page.locator("[data-room-status]")).toBeHidden();
    expect(fetches).toBe(1);
  } finally {
    release();
  }
});

test("a slow room turns the page without a spinner and navigation can cancel it", async ({ page }) => {
  await page.setViewportSize({ width: 430, height: 932 });
  await page.goto("/");
  const stage = page.locator("[data-about-rooms]");
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  await page.route("**/bookshelf", async (route) => {
    if (route.request().resourceType() === "fetch") await released;
    await route.continue();
  });
  try {
    await page.getByRole("link", { name: "Bookshelf", exact: true }).click();
    await expect(stage).toHaveAttribute("aria-busy", "true");
    // Spoken, never drawn: the status is a one-pixel live region.
    const status = page.locator("[data-room-status]");
    await expect(status).toHaveText("Loading…");
    await expect(status).toHaveCSS("pointer-events", "none");
    expect((await status.boundingBox())?.width ?? 0).toBeLessThanOrEqual(1);
    await expect(page.locator('[data-about-room="letter"]')).toBeVisible();
    await page.getByRole("link", { name: "About", exact: true }).click();
    await expect(stage).not.toHaveAttribute("aria-busy");
    await expect(stage).toHaveAttribute("data-room", "letter");
    await expect(stage).not.toHaveAttribute("data-scrub");
    await expect(page.locator('[data-about-room="letter"]')).toHaveCSS("opacity", "1");
  } finally {
    release();
  }
});

test("a room is not revealed before an additional stylesheet has loaded", async ({ page }) => {
  await page.goto("/");
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  // Production route styles travel inside the HTML. Keep exercising the loader
  // for future external material styles by adding one to the fetched document.
  await page.route("**/bookshelf", async (route) => {
    const response = await route.fetch();
    const html = await response.text();
    await route.fulfill({
      response,
      body: html.replace("</head>", '<link rel="stylesheet" href="/room-test.css"></head>'),
    });
  });
  await page.route("**/room-test.css", async (route) => {
    await released;
    await route.fulfill({
      contentType: "text/css",
      body: '[data-about-room="bookshelf"] { --room-test-ready: loaded; }',
    });
  });
  try {
    await page.getByRole("link", { name: "Bookshelf", exact: true }).click();
    await expect(page.locator("[data-room-status]")).toBeVisible();
    await expect(page.locator('[data-about-room="letter"]')).toBeVisible();
    await expect(page.locator('[data-about-room="bookshelf"]')).toHaveCount(0);
    release();
    await expect(page.locator("[data-about-rooms]")).toHaveAttribute("data-room", "bookshelf");
    await expect(page.locator('[data-about-room="bookshelf"]')).toBeVisible();
    await expect(page.locator('[data-about-room="bookshelf"]')).toHaveCSS("--room-test-ready", "loaded");
  } finally {
    release();
  }
});

test("both routes deliver their render styles with the document", async ({ page }) => {
  const stylesheets: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "stylesheet") stylesheets.push(request.url());
  });
  // Direct visits exercise the cold render path for each standalone document.
  for (const path of ["/", "/bookshelf"]) {
    await page.goto(path);
    await expect(page.locator("[data-about-rooms]")).toBeVisible();
    expect(stylesheets).toEqual([]);
  }
  /* eslint-enable no-await-in-loop */
});

test("cancelled feature imports do not initialize the inactive room", async ({ page }) => {
  await page.goto("/bookshelf");
  const { promise: requested, resolve: requestedModule } = Promise.withResolvers<void>();
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  await page.route("**/_astro/signature-dog.*.js", async (route) => {
    requestedModule();
    await released;
    await route.continue();
  });
  try {
    await page.getByRole("link", { name: "About", exact: true }).click();
    await requested;
    await page.getByRole("link", { name: "Bookshelf", exact: true }).click();
    release();
    await page.waitForLoadState("networkidle");
    await expect(page.locator("[data-about-rooms]")).toHaveAttribute("data-room", "bookshelf");
    const portrait = page.locator(".about-portrait");
    await expect(portrait).toHaveAttribute("role", "img");
    await expect(portrait).not.toHaveAttribute("tabindex");
    await page.getByRole("link", { name: "About", exact: true }).click();
    await expect(page.locator("[data-about-rooms]")).toHaveAttribute("data-room", "letter");
    await expect(portrait).toHaveAttribute("role", "button");
    await expect(portrait).toHaveAttribute("tabindex", "0");
  } finally {
    release();
  }
});

test("room changes replace history and keep route metadata in sync", async ({ page }) => {
  await page.goto("/");
  const historyLength = await page.evaluate(() => history.length);
  for (const [name, path, title] of [
    ["Bookshelf", "/bookshelf/", "Bookshelf | Braden Marshall"],
    ["About", "/", "Braden Marshall"],
    ["Bookshelf", "/bookshelf/", "Bookshelf | Braden Marshall"],
  ] as const) {
    await page.getByRole("link", { name, exact: true }).click();
    await expect(page).toHaveTitle(title);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `https://bradenm.co.uk${path}`);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", title);
    await expect(page.locator('meta[name="twitter:title"]')).toHaveAttribute("content", title);
    expect(await page.evaluate(() => history.length)).toBe(historyLength);
  }
  /* eslint-enable no-await-in-loop */
});

test("modified, targeted, download, and already handled links keep their native behavior", async ({ page }) => {
  await page.goto("/");
  const prevented = await page.getByRole("link", { name: "Bookshelf", exact: true }).evaluate((link) => {
    const outcomes: boolean[] = [];
    for (const kind of ["modified", "target", "download", "handled"]) {
      if (kind === "target") link.setAttribute("target", "_blank");
      if (kind === "download") link.setAttribute("download", "bookshelf.html");
      const event = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        ctrlKey: kind === "modified",
      });
      if (kind === "handled") event.preventDefault();
      document.addEventListener(
        "click",
        (click) => {
          outcomes.push(click.defaultPrevented);
          // Observe the room handler, then suppress the native action in this test.
          click.preventDefault();
        },
        { once: true },
      );
      link.dispatchEvent(event);
      link.removeAttribute("target");
      link.removeAttribute("download");
    }
    return outcomes;
  });
  expect(prevented).toEqual([false, false, false, true]);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator("[data-about-rooms]")).not.toHaveAttribute("aria-busy");
});

test("a tap opens Connect in a browser whose clicks do not say they were taps", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  const connect = page.getByRole("button", { name: "Connect", exact: true });
  // Safari neither focuses a pressed button nor sends its click as a pointer event.
  const tap = () =>
    connect.evaluate((button) => {
      button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  await tap();
  await expect(connect).toHaveAttribute("aria-expanded", "true");
  const place = page.getByRole("link", { name: "GitHub (opens in a new tab)", exact: true });
  await expect(place).toBeVisible();
  await expect(place.locator("..")).toHaveCSS("opacity", "1");
  await tap();
  await expect(connect).toHaveAttribute("aria-expanded", "false");
  await expect(place).toBeHidden();
});

test.describe("on a touch screen", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("the tap that closes Connect presses nothing beneath it", async ({ page }) => {
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    const connect = page.getByRole("button", { name: "Connect", exact: true });
    const link = page.locator("[data-career-trigger], .inline-entity").last();
    await link.scrollIntoViewIfNeeded();
    await connect.tap();
    await expect(connect).toHaveAttribute("aria-expanded", "true");
    await page.evaluate(() => {
      document.addEventListener("click", () => {
        document.documentElement.dataset["pressed"] = "yes";
      });
    });
    await link.tap();
    await expect(connect).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("html")).not.toHaveAttribute("data-pressed", "yes");
    // Only the one tap is spent.
    await page.evaluate(() => {
      document.body.click();
    });
    await expect(page.locator("html")).toHaveAttribute("data-pressed", "yes");
  });
});
