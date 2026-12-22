/** Render every platform's shortcut label in SSR markup, preserving first-paint widths. */
type Platform = "mac" | "windows" | "linux";
const PLATFORMS = ["mac", "windows", "linux"] as const;
const MODIFIERS = ["Control", "Alt", "Shift", "Meta"] as const;
type Modifier = (typeof MODIFIERS)[number];

const MODIFIER_ALIASES = {
  control: "Control",
  ctrl: "Control",
  alt: "Alt",
  option: "Alt",
  shift: "Shift",
  meta: "Meta",
  cmd: "Meta",
  command: "Meta",
  mod: "Mod",
} satisfies Record<string, Modifier | "Mod">;
const MODIFIER_LABELS = {
  mac: { Control: "⌃", Alt: "⌥", Shift: "⇧", Meta: "⌘" },
  windows: { Control: "Ctrl", Alt: "Alt", Shift: "Shift", Meta: "Win" },
  linux: { Control: "Ctrl", Alt: "Alt", Shift: "Shift", Meta: "Super" },
} satisfies Record<Platform, Record<Modifier, string>>;
const KEY_LABELS = {
  Escape: "Esc",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Enter: "↵",
  Backspace: "⌫",
  Delete: "⌦",
  Tab: "⇥",
  Space: "␣",
};

type ShortcutDisplay = {
  ariaKeyShortcuts: string;
  variants: { display: string; platforms: string }[];
};

/** Format canonical key names and Ctrl/Control, Alt/Option, Cmd/Meta, Shift or Mod chords. */
export function resolveShortcutDisplay(hotkey: string, separator?: string | null): ShortcutDisplay {
  const tokens = hotkey.split("+").map((token) => token.trim());
  const rawKey = tokens.pop() ?? "";
  const key = rawKey.length === 1 || /^f\d+$/i.test(rawKey) ? rawKey.toUpperCase() : rawKey;
  const requested = new Set(
    tokens.map(
      (token) =>
        Object.entries(MODIFIER_ALIASES).find(([alias]) => alias === token.toLowerCase())?.[1],
    ),
  );
  const keyLabel = Object.entries(KEY_LABELS).find(([name]) => name === key)?.[1] ?? key;
  const variants: ShortcutDisplay["variants"] = [];
  const spellings = new Set<string>();

  for (const platform of PLATFORMS) {
    const modifiers = new Set(requested);
    if (modifiers.delete("Mod")) modifiers.add(platform === "mac" ? "Meta" : "Control");
    spellings.add([...MODIFIERS.filter((modifier) => modifiers.has(modifier)), key].join("+"));

    // Command leads a macOS chord unless it also has an explicit Control modifier.
    const order =
      platform === "mac" && modifiers.has("Meta") && !modifiers.has("Control")
        ? (["Meta", "Alt", "Shift"] as const)
        : MODIFIERS;
    const labels = order
      .filter((modifier) => modifiers.has(modifier))
      .map((modifier) => MODIFIER_LABELS[platform][modifier]);
    labels.push(keyLabel);
    const joiner =
      separator === undefined
        ? platform === "mac"
          ? ""
          : "+"
        : (separator ?? (platform === "mac" ? " " : "+"));
    const display = labels.join(joiner);
    const matching = variants.find((variant) => variant.display === display);
    if (matching) matching.platforms += ` ${platform}`;
    else variants.push({ display, platforms: platform });
  }

  return { ariaKeyShortcuts: [...spellings].join(" "), variants };
}
