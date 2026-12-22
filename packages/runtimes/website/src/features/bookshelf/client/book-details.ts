import { parseBookDetails, type BookDetails } from "@bradenm/bookshelf/book-details";

export function createBookDetailsLoader(url = "/bookshelf/details.json") {
  let records: Promise<BookDetails[]> | undefined;
  return () => {
    records ??= fetch(url)
      .then(async (response) => {
        if (!response.ok) throw new Error("The book details could not load.");
        return parseBookDetails(await response.text());
      })
      .catch(() => {
        records = undefined;
        return [];
      });
    return records;
  };
}

export const loadBookDetails = createBookDetailsLoader();

export function paintBookDetails(dialog: HTMLElement, details?: BookDetails) {
  const body = dialog.querySelector<HTMLElement>("[data-inspect-extra]");
  const description = dialog.querySelector<HTMLElement>("[data-inspect-description]");
  const facts = dialog.querySelector<HTMLElement>("[data-inspect-facts]");
  const categories = dialog.querySelector<HTMLElement>("[data-inspect-categories]");
  const footer = dialog.querySelector<HTMLElement>("[data-inspect-footer]");
  if (!body || !description || !facts || !categories) return;
  description.textContent = details?.description ?? "";
  fullDescriptions.set(description, description.textContent);
  description.hidden = !details?.description;
  facts.replaceChildren();
  for (const [label, value] of [
    ["First published", details?.firstPublished],
    ["Pages", details?.pages],
    ["Publisher", details?.publisher],
    ["Cover edition", details?.released === details?.firstPublished ? undefined : details?.released],
  ]) {
    if (!label || !value) continue;
    const row = document.createElement("div");
    const term = document.createElement("dt");
    const definition = document.createElement("dd");
    term.textContent = label;
    definition.textContent = value;
    row.append(term, definition);
    facts.append(row);
  }
  facts.hidden = !facts.childElementCount;
  if (footer) footer.hidden = facts.hidden;
  categories.replaceChildren();
  for (const label of details?.categories ?? []) {
    const category = document.createElement("li");
    category.className = "book-inspector__category";
    const button = document.createElement("button");
    button.type = "button";
    button.dataset["bookCategory"] = label;
    button.textContent = label;
    button.setAttribute("aria-label", `Show books in ${label}`);
    category.append(button);
    categories.append(category);
  }
  categories.hidden = !categories.childElementCount;
  body.hidden = description.hidden;
  fitBookDetails(dialog);
}

const fullDescriptions = new WeakMap<HTMLElement, string>();

/**
 * The book gives up its height first. When a very short window still cannot hold
 * the note, end the description at an earlier word rather than make it scroll.
 */
export function fitBookDetails(dialog: HTMLElement) {
  const description = dialog.querySelector<HTMLElement>("[data-inspect-description]");
  const layout = dialog.querySelector<HTMLElement>("[data-inspect-layout]");
  if (!description || !layout || description.hidden || dialog.clientHeight === 0) return;
  const full = fullDescriptions.get(description) ?? description.textContent;
  // The layout box, not the scroll range: the note's entrance would count as overflow.
  const fits = (text: string) => {
    description.textContent = text;
    return layout.offsetHeight <= dialog.clientHeight;
  };
  if (fits(full)) return;
  const words = full.replace(/…$/, "").split(" ");
  let kept = Math.min(8, words.length);
  let beyond = words.length;
  while (beyond - kept > 1) {
    const middle = Math.floor((kept + beyond) / 2);
    if (fits(shortened(words, middle))) kept = middle;
    else beyond = middle;
  }
  description.textContent = shortened(words, kept);
}

function shortened(words: string[], count: number) {
  return `${words
    .slice(0, count)
    .join(" ")
    .replace(/[\s,;:.]+$/, "")}…`;
}
