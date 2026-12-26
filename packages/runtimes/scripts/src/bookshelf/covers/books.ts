const UNKNOWN_AUTHOR = "Unknown author";

/** One title on the shelf, however many formats of it the catalogue lists. */
export interface ShelfBook {
  readonly key: string;
  readonly title: string;
  readonly author: string;
}

export function normalizeText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** The catalogue's titles in shelf order. A title may hold commas; the author and format after it do not. */
export function readShelf(csv: string): ShelfBook[] {
  const books = new Map<string, ShelfBook>();
  for (const line of csv.trim().split(/\r?\n/).slice(1)) {
    const parts = line.split(",");
    parts.pop();
    const author = parts.pop()?.trim() || UNKNOWN_AUTHOR;
    const title = parts.join(",").trim();
    const key = `${normalizeText(title)}::${normalizeText(author)}`;
    if (!books.has(key)) books.set(key, { key, title, author });
  }
  return [...books.values()];
}

export function isAnonymous(book: { readonly author: string }): boolean {
  return book.author === UNKNOWN_AUTHOR;
}

function slug(value: string) {
  return normalizeText(value).replace(/ +/g, "-") || "untitled";
}

/** The start of a cover's filename, before its size and hash. */
export function coverFileBase(book: ShelfBook): string {
  return `${slug(book.title)}.${slug(book.author)}`.slice(0, 120);
}

/** How well a found title or author fits the wanted one: 5 is the same, 4 contains it, less is shared words. */
export function scoreMatch(candidate: string, target: string): number {
  if (!candidate || !target) return 0;
  if (candidate === target) return 5;
  if (candidate.includes(target) || target.includes(candidate)) return 4;
  const words = target.split(" ").filter((word) => word.length > 2);
  return words.filter((word) => candidate.includes(word)).length / Math.max(words.length, 1);
}

function squash(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

function titleVariants(title: string) {
  const variants = [title.trim(), title.replace(/\s+\d+(?:st|nd|rd|th)\s+edition$/i, "").trim()];
  if (title.includes(":")) variants.push((title.split(":")[0] ?? "").trim());
  if (title.includes("(")) variants.push(squash(title.replace(/\(.*?\)/g, " ")));
  return [...new Set(variants)].filter(Boolean);
}

function withoutTitles(author: string) {
  return squash(
    author
      .replace(/\(.*?\)/g, " ")
      .replace(/\bdr\.?\s+/gi, " ")
      .replace(/\bm\.?d\.?\b/gi, " ")
      .replace(/\bed\.?\b/gi, " ")
      .replace(/\bnarrated by.*$/gi, " "),
  );
}

function authorVariants(book: ShelfBook) {
  if (isAnonymous(book)) return [];
  const names = [book.author, ...book.author.split("&").map((part) => part.trim())];
  return [...new Set(names.flatMap((name) => [name, withoutTitles(name)]))].filter(Boolean);
}

/** The searches worth trying for a book, the most exact first. An empty author asks for the title alone. */
export function searchAttempts(book: ShelfBook): { title: string; author: string }[] {
  const authors = [...authorVariants(book).slice(0, 3), ""];
  return titleVariants(book.title).flatMap((title) => authors.map((author) => ({ title, author })));
}
