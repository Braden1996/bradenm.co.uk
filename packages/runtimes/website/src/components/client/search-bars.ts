import { registerShortcut } from "@bradenm/browser-kit/hotkeys";

/** Smaller than any keyboard, larger than what iOS 26 leaves in the visual viewport after one has gone. */
const LEAST_KEYBOARD = 100;

const controllers = new Map<HTMLElement, AbortController>();

export function initializeSearchBars() {
  for (const root of document.querySelectorAll<HTMLElement>("[data-overlay-search]")) {
    if (controllers.has(root)) continue;

    const input = root.querySelector<HTMLInputElement>("[data-search-input]");
    const focus = root.querySelector<HTMLButtonElement>("[data-focus-search]");
    const clear = root.querySelector<HTMLButtonElement>("[data-clear-search]");
    if (!input || !focus || !clear) continue;

    const controller = new AbortController();
    const { signal } = controller;
    controllers.set(root, controller);

    const mobile = matchMedia("(max-width: 760px)");
    const viewport = window.visualViewport;
    const toolbar = root.closest<HTMLElement>("[data-room-toolbar]");
    let keyboardInset = 0;

    const syncKeyboardInset = () => {
      if (!toolbar) return;
      // Fixed controls already have their first-paint position in CSS. Only
      // an open keyboard needs the smaller visual viewport's bottom edge.
      // Retain the offset through blur until the keyboard actually retracts,
      // so pressing a neighbouring category chip cannot move it before click.
      keyboardInset =
        mobile.matches && (root.contains(document.activeElement) || keyboardInset > 0) && viewport?.scale === 1
          ? Math.max(0, innerHeight - viewport.height - viewport.offsetTop)
          : 0;
      // Following that leftover would move the search up and down with the page.
      if (!root.contains(document.activeElement) && keyboardInset < LEAST_KEYBOARD) keyboardInset = 0;
      if (keyboardInset > 0) toolbar.style.setProperty("--search-keyboard-inset", `${keyboardInset}px`);
      else toolbar.style.removeProperty("--search-keyboard-inset");
    };

    const syncClearLabel = () => {
      clear.setAttribute("aria-label", input.value ? "Clear search" : "Leave search");
      root.toggleAttribute("data-search-filled", !!input.value);
    };

    const focusSearch = () => {
      input.focus();
      input.select();
      syncClearLabel();
    };

    const clearOrLeave = () => {
      if (input.value) {
        input.value = "";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.focus();
      } else {
        input.blur();
        clear.blur();
      }
    };

    // Keep a pointer press from swapping the focused hint before its click.
    for (const button of [focus, clear]) {
      button.addEventListener(
        "pointerdown",
        (event) => {
          if (event.button === 0) event.preventDefault();
        },
        { signal },
      );
    }

    focus.addEventListener("click", focusSearch, { signal });
    clear.addEventListener("click", clearOrLeave, { signal });
    input.addEventListener("input", syncClearLabel, { signal });
    input.addEventListener("focus", syncClearLabel, { signal });
    input.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Enter" && !event.isComposing && mobile.matches) input.blur();
      },
      { signal },
    );
    root.addEventListener("focusin", syncKeyboardInset, { signal });
    root.addEventListener("focusout", syncKeyboardInset, { signal });
    window.addEventListener("resize", syncKeyboardInset, { passive: true, signal });
    viewport?.addEventListener("resize", syncKeyboardInset, { passive: true, signal });
    viewport?.addEventListener("scroll", syncKeyboardInset, { passive: true, signal });
    syncClearLabel();

    registerShortcut("Escape", clearOrLeave, { signal, target: root, ignoreInputs: false });
    for (const hotkey of ["/", "Mod+K"] as const) {
      registerShortcut(
        hotkey,
        (event) => {
          // The control can share a document with another, hidden room.
          if (!root.checkVisibility({ visibilityProperty: true })) return;
          event.preventDefault();
          focusSearch();
        },
        { signal, ignoreInputs: true, preventDefault: false, stopPropagation: false },
      );
    }
  }
}
