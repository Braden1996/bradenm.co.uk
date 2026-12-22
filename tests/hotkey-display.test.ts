import { describe, expect, test } from "bun:test";
import { resolveShortcutDisplay } from "../src/utils/hotkey-display";

describe("server-rendered shortcut labels", () => {
  test("slash and Escape share one stable label across all platforms", () => {
    expect(resolveShortcutDisplay("/")).toEqual({
      ariaKeyShortcuts: "/",
      variants: [{ display: "/", platforms: "mac windows linux" }],
    });
    expect(resolveShortcutDisplay("Escape")).toEqual({
      ariaKeyShortcuts: "Escape",
      variants: [{ display: "Esc", platforms: "mac windows linux" }],
    });
  });

  test("Mod chords advertise both bindings while keeping native platform labels", () => {
    expect(resolveShortcutDisplay("Mod+K")).toEqual({
      ariaKeyShortcuts: "Meta+K Control+K",
      variants: [
        { display: "⌘K", platforms: "mac" },
        { display: "Ctrl+K", platforms: "windows linux" },
      ],
    });
    expect(resolveShortcutDisplay("Mod+Shift+K")).toEqual({
      ariaKeyShortcuts: "Shift+Meta+K Control+Shift+K",
      variants: [
        { display: "⌘⇧K", platforms: "mac" },
        { display: "Ctrl+Shift+K", platforms: "windows linux" },
      ],
    });
  });

  test("canonical modifier order and explicit Meta names remain platform-specific", () => {
    expect(resolveShortcutDisplay("Control+Alt+Shift+Meta+K")).toEqual({
      ariaKeyShortcuts: "Control+Alt+Shift+Meta+K",
      variants: [
        { display: "⌃⌥⇧⌘K", platforms: "mac" },
        { display: "Ctrl+Alt+Shift+Win+K", platforms: "windows" },
        { display: "Ctrl+Alt+Shift+Super+K", platforms: "linux" },
      ],
    });
    expect(resolveShortcutDisplay("ctrl+shift+k").variants).toEqual([
      { display: "⌃⇧K", platforms: "mac" },
      { display: "Ctrl+Shift+K", platforms: "windows linux" },
    ]);
  });

  test("custom separators and null retain their existing formatting", () => {
    expect(resolveShortcutDisplay("Mod+K", " · ").variants).toEqual([
      { display: "⌘ · K", platforms: "mac" },
      { display: "Ctrl · K", platforms: "windows linux" },
    ]);
    expect(resolveShortcutDisplay("Mod+K", null).variants).toEqual([
      { display: "⌘ K", platforms: "mac" },
      { display: "Ctrl+K", platforms: "windows linux" },
    ]);
  });
});
