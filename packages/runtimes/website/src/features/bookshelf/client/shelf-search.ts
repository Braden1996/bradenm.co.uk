import type { AtlasBook } from "@bradenm/bookshelf/atlas-layout";
import type { ShelfAnswer, ShelfRecord } from "@bradenm/bookshelf/bookshelf-ask";
import type { BookshelfPayload } from "@bradenm/bookshelf/bookshelf-data";

function firstNumber(value: string | undefined) {
  const digits = /\d+/.exec(value ?? "")?.[0];
  return digits ? Number(digits) : undefined;
}

/** Everything a card and its record say about a book, as the shelf is asked about it. */
export function shelfRecord(
  card: HTMLElement,
  book: AtlasBook,
  text: string,
  details: BookshelfPayload["books"][number]["details"],
): ShelfRecord {
  return {
    text,
    author: book.author,
    year: firstNumber(details?.firstPublished),
    pages: firstNumber(details?.pages),
    subjects: details?.categories ?? [],
    formats: book.formats,
    colours: card.dataset["bookColours"]?.split(" ") ?? [],
    colourOrder: Number(card.dataset["bookColourOrder"] ?? 0),
  };
}

const captionOf = (card: HTMLElement | undefined) => card?.querySelector<HTMLElement>(".atlas-book__caption");

const HIGHLIGHT = "shelf-match";

/** Go over the words that were asked for, wherever a caption begins one with them. */
function markMatches(cards: HTMLElement[], sought: string[]) {
  if (!("highlights" in CSS)) return;
  const grid = cards[0]?.closest("[data-book-grid]");
  CSS.highlights.delete(HIGHLIGHT);
  grid?.removeAttribute("data-marked");
  const asked = sought.filter((word) => word.length > 1);
  if (!asked.length) return;
  const ranges: Range[] = [];
  for (const card of cards) {
    if (card.hidden) continue;
    for (const line of card.querySelectorAll(".atlas-book__caption > *")) {
      const node = line.firstChild;
      const text = node?.textContent?.toLowerCase() ?? "";
      if (!node) continue;
      for (const word of asked) {
        for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + word.length)) {
          if (at > 0 && /[\p{L}\p{N}]/u.test(text[at - 1] ?? "")) continue;
          const range = new Range();
          range.setStart(node, at);
          range.setEnd(node, at + word.length);
          ranges.push(range);
        }
      }
    }
  }
  if (!ranges.length) return;
  CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges));
  grid?.setAttribute("data-marked", "");
}

interface ShelfSearch {
  /** Whether the reader is at the search, or at one of its suggestions. */
  engaged: () => boolean;
  answer: (answer: ShelfAnswer, cards: HTMLElement[]) => void;
}

/** Join the search field to what is written around it: things to ask, and what was found. */
export function connectShelfSearch(
  input: HTMLInputElement,
  records: readonly ShelfRecord[],
  signal: AbortSignal,
  shelf: { changed: () => void; enter: (pick: boolean) => void },
): ShelfSearch {
  const toolbar = input.closest<HTMLElement>("[data-bookshelf-toolbar]");
  const asks = toolbar?.querySelector<HTMLElement>("[data-shelf-asks]");
  const found = toolbar?.querySelector<HTMLElement>("[data-shelf-answer]");
  const phone = matchMedia("(max-width: 760px)");

  for (const target of [input, asks]) {
    target?.addEventListener("focusin", shelf.changed, { signal });
    target?.addEventListener("focusout", shelf.changed, { signal });
  }
  // Keep the field focused through a press, or the suggestion goes before its click lands.
  asks?.addEventListener("pointerdown", (event) => event.preventDefault(), { signal });
  asks?.addEventListener(
    "click",
    (event) => {
      const button = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-shelf-ask]") : null;
      if (!button) return;
      input.value = button.dataset["shelfAsk"] ?? "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      // On a phone the keyboard would cover the answer.
      if (phone.matches) input.blur();
      else input.focus();
    },
    { signal },
  );
  asks?.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") input.focus();
    },
    { signal },
  );
  input.addEventListener(
    "keydown",
    (event) => {
      if (event.isComposing || !input.value.trim() || phone.matches) return;
      if (event.key !== "Enter" && event.key !== "ArrowDown") return;
      event.preventDefault();
      shelf.enter(event.key === "Enter");
    },
    { signal },
  );

  return {
    engaged: () => document.activeElement === input || !!asks?.contains(document.activeElement),
    answer({ indexes, found: words, fact, sought }, cards) {
      if (found) {
        found.textContent = words;
        found.hidden = !words;
      }
      for (const card of cards) delete captionOf(card)?.dataset["foundFor"];
      for (const index of fact ? indexes : []) {
        const value = fact && records[index]?.[fact];
        const caption = captionOf(cards[index]);
        if (caption && value) caption.dataset["foundFor"] = fact === "pages" ? `${value} pages` : String(value);
      }
      markMatches(cards, sought);
    },
  };
}
