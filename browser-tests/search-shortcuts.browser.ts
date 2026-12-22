import { expect, test, type Page } from "@playwright/test";

async function browserPlatform(page: Page) {
  const platform = await page.evaluate(() => {
    const devicePlatform = navigator.platform?.toLowerCase() ?? "";
    const userAgent = navigator.userAgent?.toLowerCase() ?? "";
    if (devicePlatform.includes("mac") || userAgent.includes("mac")) return "mac";
    if (devicePlatform.includes("win") || userAgent.includes("win")) return "windows";
    return "linux";
  });
  await expect(page.locator("html")).toHaveAttribute("data-platform", platform);
  return platform;
}

test("search shortcuts focus, clear and leave the active search control", async ({ page }) => {
  await page.goto("/bookshelf");
  const platform = await browserPlatform(page);
  const search = page.locator("[data-overlay-search]:visible [data-search-input]");
  await expect(page.locator("[data-bookshelf-root]")).toHaveAttribute(
    "data-bookshelf-initialized",
    "true",
  );
  await page.keyboard.press("/");
  await expect(search).toBeFocused();
  await search.fill("a book");
  await page.keyboard.press("Escape");
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(search).not.toBeFocused();

  await page.keyboard.press("Shift+Slash");
  await expect(search).not.toBeFocused();
  await page.keyboard.press("Shift+/");
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(search).not.toBeFocused();
  await page.keyboard.press(platform === "mac" ? "Meta+k" : "Control+k");
  await expect(search).toBeFocused();
});

test("search shortcuts respect native editable controls and shadow-root inputs", async ({
  page,
}) => {
  await page.goto("/bookshelf");
  const platform = await browserPlatform(page);
  await expect(page.locator("[data-bookshelf-root]")).toHaveAttribute(
    "data-bookshelf-initialized",
    "true",
  );
  const results = await page.evaluate((mac: boolean) => {
    const controls = [
      document.createElement("input"),
      document.createElement("textarea"),
      document.createElement("select"),
      Object.assign(document.createElement("div"), { contentEditable: "true" }),
    ];
    const host = document.createElement("div");
    const shadowInput = document.createElement("input");
    host.attachShadow({ mode: "open" }).append(shadowInput);
    document.body.append(...controls, host);
    const primary = mac ? "metaKey" : "ctrlKey";
    const inspected = [...controls, shadowInput].map((control) => {
      control.focus();
      const focused = document.activeElement;
      const events = [
        new KeyboardEvent("keydown", { key: "/", bubbles: true, composed: true, cancelable: true }),
        new KeyboardEvent("keydown", {
          key: "k",
          [primary]: true,
          bubbles: true,
          composed: true,
          cancelable: true,
        }),
      ];
      for (const event of events) control.dispatchEvent(event);
      return {
        focusRetained: document.activeElement === focused,
        defaultsRetained: events.every((event) => !event.defaultPrevented),
      };
    });
    for (const control of controls) control.remove();
    host.remove();
    return inspected;
  }, platform === "mac");
  for (const result of results) {
    expect(result.focusRetained).toBe(true);
    expect(result.defaultsRetained).toBe(true);
  }
});
