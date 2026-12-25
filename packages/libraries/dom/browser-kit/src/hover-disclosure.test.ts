import { describe, expect, test } from "bun:test";

import { bindHoverDisclosure } from "./hover-disclosure";

/** Exercise delegated browser events with deterministic, manually advanced timers. */
function withDisclosure(run: (fixture: ReturnType<typeof createFixture>) => void) {
  const fixture = createFixture();
  const replacements = {
    document: fixture.document,
    window: fixture.window,
    Element: fixture.Element,
    Node: fixture.Element,
  };
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries(replacements)) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const disclosure = bindHoverDisclosure({
    triggerSelector: "[data-trigger]",
    surfaceSelector: "[data-surface]",
    open: () => {
      fixture.opened += 1;
    },
    retarget: () => {
      fixture.opened += 1;
    },
    close: () => {
      fixture.closed += 1;
    },
  });
  try {
    run(fixture);
  } finally {
    disclosure.destroy();
    for (const [key, original] of originals) {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

function createFixture() {
  const timers = new Map<number, () => void>();
  let nextTimer = 0;
  const document = Object.assign(new EventTarget(), { activeElement: null });
  const window = Object.assign(new EventTarget(), {
    setTimeout(callback: () => void) {
      timers.set(++nextTimer, callback);
      return nextTimer;
    },
    clearTimeout(id: number) {
      timers.delete(id);
    },
  });

  class FixtureElement extends EventTarget {
    closest(selector: string) {
      return selector.split(", ").includes("[data-trigger]") ? this : null;
    }
  }
  const trigger = new FixtureElement();
  const fixture = {
    document,
    window,
    Element: FixtureElement,
    opened: 0,
    closed: 0,
    dispatch(type: string, properties: Record<string, string | EventTarget | null> = {}, onWindow = false) {
      const event = new Event(type);
      for (const [key, value] of Object.entries(properties)) {
        Object.defineProperty(event, key, { value });
      }
      (onWindow ? window : document).dispatchEvent(event);
    },
    hover() {
      fixture.dispatch("pointerover", { target: trigger, pointerType: "mouse" });
    },
    leave() {
      fixture.dispatch("pointerout", {
        target: trigger,
        relatedTarget: null,
        pointerType: "mouse",
      });
    },
    runTimers() {
      const pending = [...timers.values()];
      timers.clear();
      for (const callback of pending) callback();
    },
  };
  return fixture;
}

describe("delayed hover disclosures", () => {
  test("Escape cancels an impending open and suppresses resting on the same trigger", () => {
    withDisclosure((fixture) => {
      fixture.hover();
      fixture.dispatch("keydown", { key: "Escape" });
      fixture.runTimers();
      fixture.hover();
      fixture.runTimers();
      expect(fixture.opened).toBe(0);

      fixture.leave();
      fixture.hover();
      fixture.runTimers();
      expect(fixture.opened).toBe(1);
    });
  });

  test("scroll cancels an impending open before it can show at the old position", () => {
    withDisclosure((fixture) => {
      fixture.hover();
      fixture.dispatch("scroll", {}, true);
      fixture.runTimers();

      expect(fixture.opened).toBe(0);
      expect(fixture.closed).toBe(0);
    });
  });

  test("an outside click cancels an impending open", () => {
    withDisclosure((fixture) => {
      fixture.hover();
      fixture.dispatch("click");
      fixture.runTimers();

      expect(fixture.opened).toBe(0);
    });
  });

  test("room changes cancel an impending open", () => {
    withDisclosure((fixture) => {
      fixture.hover();
      fixture.dispatch("site:room-change");
      fixture.runTimers();

      expect(fixture.opened).toBe(0);
    });
  });
});
