/*
 * The site's menu: the letterhead's left corner. The rooms first — the tab
 * naming the address the reader is at wears the site's painted line — then
 * Connect, whose own places are written out when the pointer rests on it.
 *
 * With a pointer or a keyboard the opening is CSS (`:hover`, `:focus-within` on
 * the item), so it works before this module runs and without scripting. This adds
 * the button's honesty, `aria-expanded` saying what is actually showing, and the
 * tap: a phone neither hovers nor, on iOS, focuses a button that is pressed.
 */
import { normaliseMenuPath } from "../lib/site-menu";

const CONNECT = "[data-site-menu-connect]";
const TRIGGER = "[data-site-menu-connect-trigger]";
const ROOM_TAB = "[data-site-menu-path]";

/**
 * Mark the tab that names `path` as the one the reader is at. The server has
 * already marked the tab its route names; this is for the rooms that change
 * under the reader without a navigation (about-rooms).
 */
export function markMenuPath(path: string) {
  const current = normaliseMenuPath(path);

  for (const tab of document.querySelectorAll<HTMLElement>(ROOM_TAB)) {
    if (tab.dataset["siteMenuPath"] === current) {
      tab.setAttribute("aria-current", "page");
    } else {
      tab.removeAttribute("aria-current");
    }
  }
}

/** Put a list away, whichever of its signals was holding it open. */
function close(item: HTMLElement) {
  const trigger = item.querySelector<HTMLElement>(TRIGGER);
  delete item.dataset["open"];
  item.dataset["dismissed"] = "";
  trigger?.setAttribute("aria-expanded", "false");
  trigger?.blur();
}

let lifecycleBound = false;
const boundItems = new WeakSet<HTMLElement>();

function bindConnect(item: HTMLElement) {
  const trigger = item.querySelector<HTMLElement>(TRIGGER);

  if (!trigger) {
    return;
  }

  const say = (open: boolean) => trigger.setAttribute("aria-expanded", String(open));

  /*
   * Reporting what CSS is already showing, never deciding it: `:hover` and
   * `:focus-within` are the state, and these only put it into words. Which
   * means a closer has to check the OTHER signal before it claims a close —
   * a pointer leaving a mark whose list still holds focus has closed nothing.
   */
  const left = () => {
    if (item.matches(":hover") || item.contains(document.activeElement)) {
      return;
    }
    delete item.dataset["dismissed"];
    say(false);
  };

  item.addEventListener("pointerenter", (event) => {
    if (event.pointerType !== "touch") say(true);
  });
  item.addEventListener("pointerleave", (event) => {
    if (event.pointerType !== "touch") left();
  });
  // Safari's click does not say what made it, so the press before it is what is remembered.
  let touched = false;
  trigger.addEventListener("pointerdown", (event) => {
    touched = event.pointerType === "touch";
  });
  trigger.addEventListener("click", () => {
    if (!touched) return;
    touched = false;
    if (item.hasAttribute("data-open")) {
      close(item);
    } else {
      delete item.dataset["dismissed"];
      item.dataset["open"] = "";
      say(true);
    }
  });
  item.addEventListener("focusin", () => say(true));
  item.addEventListener("focusout", (event) => {
    if (!(event.relatedTarget instanceof Node) || !item.contains(event.relatedTarget)) {
      /* Focus has not moved yet at focusout time, so ask on the next task. */
      setTimeout(left);
    }
  });
}

/*
 * Escape puts the list away without asking the reader to move the pointer off
 * it, which is what WCAG 1.4.13 means by dismissible — the one thing a hover
 * rule cannot do for itself, the pointer still being where it was. The flag is
 * cleared the moment the pointer or focus leaves, so the mark opens normally
 * the next time it is rested on.
 *
 * Bound ONCE for the document, not once per mark: the strip is re-rendered on
 * every arrival, and a listener per arrival would pile up around detached
 * elements. It finds whichever mark is open rather than closing over one.
 */
function bindDismiss() {
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") {
      return;
    }

    for (const trigger of document.querySelectorAll<HTMLElement>(`${TRIGGER}[aria-expanded="true"]`)) {
      const item = trigger.closest<HTMLElement>(CONNECT);

      if (item) close(item);
    }
  });
  // A tapped list closes when the reader presses anywhere else, and that tap does only
  // that: whatever lay under the finger on the page is not pressed as well.
  let dismissing = false;
  document.addEventListener("pointerdown", (event) => {
    dismissing = false;
    const target = event.target instanceof Element ? event.target : undefined;
    for (const item of document.querySelectorAll<HTMLElement>(`${CONNECT}[data-open]`)) {
      if (target && item.contains(target)) continue;
      close(item);
      dismissing = event.pointerType === "touch" && !target?.closest(".site-menu");
    }
  });
  document.addEventListener(
    "click",
    (event) => {
      if (!dismissing) return;
      dismissing = false;
      event.preventDefault();
      event.stopPropagation();
    },
    { capture: true },
  );
}

export function bindSiteMenu() {
  if (!lifecycleBound) {
    lifecycleBound = true;
    bindDismiss();
  }

  for (const item of document.querySelectorAll<HTMLElement>(CONNECT)) {
    if (boundItems.has(item)) {
      continue;
    }
    boundItems.add(item);
    bindConnect(item);
  }
}
