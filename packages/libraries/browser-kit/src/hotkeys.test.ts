import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { registerShortcut } from "./hotkeys";

class ShortcutDocument extends EventTarget {
  documentElement = { dataset: { platform: "linux" } };
  activeElement: ShortcutElement | null = null;
  createElement() {
    return new ShortcutElement(this);
  }
}

class ShortcutElement extends EventTarget {
  isContentEditable = false;
  inputLike = false;
  readonly ownerDocument: ShortcutDocument;
  constructor(ownerDocument: ShortcutDocument) {
    super();
    this.ownerDocument = ownerDocument;
  }
  matches() {
    return this.inputLike;
  }
}

type KeyInit = Partial<Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "repeat" | "code">> & {
  key: string;
};

class ShortcutEvent extends Event {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat: boolean;
  code: string;
  propagationStopped = false;
  constructor(init: KeyInit, path: EventTarget[]) {
    super("keydown", { cancelable: true });
    this.key = init.key;
    this.ctrlKey = init.ctrlKey ?? false;
    this.metaKey = init.metaKey ?? false;
    this.altKey = init.altKey ?? false;
    this.shiftKey = init.shiftKey ?? false;
    this.repeat = init.repeat ?? false;
    this.code = init.code ?? "";
    Object.defineProperty(this, "composedPath", { value: () => path });
  }
  override stopPropagation() {
    this.propagationStopped = true;
    super.stopPropagation();
  }
}

let fixture: ShortcutDocument;
const originals = new Map<string, PropertyDescriptor | undefined>();
beforeEach(() => {
  fixture = new ShortcutDocument();
  for (const [key, value] of Object.entries({
    document: fixture,
    HTMLElement: ShortcutElement,
    KeyboardEvent: ShortcutEvent,
  })) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
});
afterEach(() => {
  for (const [key, original] of originals) {
    if (original) Object.defineProperty(globalThis, key, original);
    else Reflect.deleteProperty(globalThis, key);
  }
});

function press(init: KeyInit, target: EventTarget = fixture, path = [target]) {
  const event = new ShortcutEvent(init, path);
  target.dispatchEvent(event);
  return event;
}

describe("native search shortcuts", () => {
  test("slash accepts the printed slash with or without Shift and rejects conflicting modifiers", () => {
    let calls = 0;
    registerShortcut("/", () => {
      calls += 1;
    });
    press({ key: "/" });
    press({ key: "/", shiftKey: true });
    for (const modifiers of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      press({ key: "/", ...modifiers });
    }
    press({ key: "?", shiftKey: true });
    expect(calls).toBe(2);
  });

  test("Mod+K follows the platform stamp and requires exactly its advertised modifiers", () => {
    for (const platform of ["mac", "windows", "linux"]) {
      fixture.documentElement.dataset.platform = platform;
      let calls = 0;
      const unregister = registerShortcut("Mod+K", () => {
        calls += 1;
      });
      const primary = platform === "mac" ? { metaKey: true } : { ctrlKey: true };
      press({ key: "k", ...primary });
      press({ key: "K", ...primary, repeat: true });
      press({ key: "k" });
      press({ key: "k", ...primary, shiftKey: true });
      press({ key: "k", ...primary, altKey: true });
      press({ key: "k", ctrlKey: true, metaKey: true });
      expect(calls).toBe(2);
      unregister();
    }
  });

  test("editable focus and editable nodes in a composed event path suppress search activation", () => {
    let calls = 0;
    registerShortcut("/", () => {
      calls += 1;
    });
    registerShortcut(
      "Mod+K",
      () => {
        calls += 1;
      },
      { ignoreInputs: true },
    );
    const input = fixture.createElement();
    input.inputLike = true;
    fixture.activeElement = input;
    press({ key: "/" });
    press({ key: "k", ctrlKey: true });
    fixture.activeElement = null;
    press({ key: "/" }, fixture, [input, fixture]);
    input.inputLike = false;
    input.isContentEditable = true;
    press({ key: "/" }, fixture, [input, fixture]);
    expect(calls).toBe(0);
  });

  test("Mod+K keeps physical-key fallback for dead keys without claiming other typed letters", () => {
    let calls = 0;
    registerShortcut("Mod+K", () => {
      calls += 1;
    });
    press({ key: "Dead", code: "KeyK", ctrlKey: true });
    press({ key: "§", code: "KeyK", ctrlKey: true });
    press({ key: "j", code: "KeyK", ctrlKey: true });
    expect(calls).toBe(2);
  });

  test("Escape remains scoped to its search control and works in editable inputs", () => {
    const root = document.createElement("div");
    const input = fixture.createElement();
    input.inputLike = true;
    fixture.activeElement = input;
    let calls = 0;
    registerShortcut(
      "Escape",
      () => {
        calls += 1;
      },
      { target: root, ignoreInputs: false },
    );
    press({ key: "Escape" });
    press({ key: "Escape" }, root, [input, root]);
    press({ key: "Escape", shiftKey: true }, root, [input, root]);
    expect(calls).toBe(1);
  });

  test("event defaults are claimed only for a matching shortcut", () => {
    registerShortcut("Escape", () => {});
    const other = press({ key: "Enter" });
    expect(other.defaultPrevented).toBe(false);
    expect(other.propagationStopped).toBe(false);
    const matching = press({ key: "Escape" });
    expect(matching.defaultPrevented).toBe(true);
    expect(matching.propagationStopped).toBe(true);
  });

  test("callbacks can handle prevention and propagation themselves", () => {
    registerShortcut("/", () => {}, { preventDefault: false, stopPropagation: false });
    const event = press({ key: "/" });
    expect(event.defaultPrevented).toBe(false);
    expect(event.propagationStopped).toBe(false);
  });

  test("an already-aborted registration cannot replace or add to a live shortcut", () => {
    let calls = 0;
    registerShortcut("Escape", () => {
      calls += 1;
    });
    const controller = new AbortController();
    controller.abort();
    registerShortcut(
      "Escape",
      () => {
        calls += 1;
      },
      { signal: controller.signal },
    );
    press({ key: "Escape" });
    expect(calls).toBe(1);
  });

  test("abort and manual unregister remove their native keydown listeners", () => {
    let calls = 0;
    const controller = new AbortController();
    registerShortcut(
      "Escape",
      () => {
        calls += 1;
      },
      { signal: controller.signal },
    );
    press({ key: "Escape" });
    controller.abort();
    press({ key: "Escape" });
    const removed = spyOn(fixture, "removeEventListener");
    try {
      const unregister = registerShortcut("Escape", () => {
        calls += 1;
      });
      unregister();
      press({ key: "Escape" });
      expect(removed).toHaveBeenCalled();
      expect(calls).toBe(1);
    } finally {
      removed.mockRestore();
    }
  });
});
