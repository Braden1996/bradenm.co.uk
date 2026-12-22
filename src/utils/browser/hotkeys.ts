type Shortcut = "/" | "Mod+K" | "Escape";

type ShortcutOptions = {
  signal?: AbortSignal;
  target?: HTMLElement | Document;
  ignoreInputs?: boolean;
  preventDefault?: boolean;
  stopPropagation?: boolean;
};

function editable(target: EventTarget | null | undefined) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.matches(
        "textarea, select, input:not([type=button]):not([type=submit]):not([type=reset])",
      ))
  );
}

/** Bind the site's search shortcuts with native event and abort lifecycles. */
export function registerShortcut(
  shortcut: Shortcut,
  callback: (event: KeyboardEvent) => void,
  {
    signal,
    target = document,
    ignoreInputs = shortcut === "/",
    preventDefault = true,
    stopPropagation = true,
  }: ShortcutOptions = {},
) {
  const owner = target instanceof HTMLElement ? target.ownerDocument : target;
  // The head stamps this before first paint, keeping labels and bindings in agreement.
  const mac = owner.documentElement.dataset.platform === "mac";
  const ctrl = shortcut === "Mod+K" && !mac;
  const meta = shortcut === "Mod+K" && mac;
  const key = shortcut === "Mod+K" ? "K" : shortcut;

  const listener = (event: Event) => {
    if (!(event instanceof KeyboardEvent)) return;
    if (
      event.altKey ||
      event.ctrlKey !== ctrl ||
      event.metaKey !== meta ||
      (shortcut !== "/" && event.shiftKey)
    ) {
      return;
    }
    const matchesKey = event.key.toUpperCase() === key.toUpperCase();
    const physicalK =
      key === "K" &&
      event.code === "KeyK" &&
      (event.key === "Dead" || (event.key.length === 1 && !/^\p{Letter}$/u.test(event.key)));
    if (!matchesKey && !physicalK) return;
    if (
      ignoreInputs &&
      ((owner.activeElement !== target && editable(owner.activeElement)) ||
        event.composedPath().some((element) => element !== target && editable(element)))
    ) {
      return;
    }
    if (preventDefault) event.preventDefault();
    if (stopPropagation) event.stopPropagation();
    callback(event);
  };

  target.addEventListener("keydown", listener, signal ? { signal } : undefined);
  return () => target.removeEventListener("keydown", listener);
}
