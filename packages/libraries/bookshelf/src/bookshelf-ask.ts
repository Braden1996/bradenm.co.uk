import { normalizeNeedle } from "./bookshelf-data";
import { findBookshelfMatchIndexes } from "./bookshelf-search";

/** What the shelf knows about a book, beyond the words on its cover. */
export interface ShelfRecord {
  /** Title and author, as `buildHaystackValue` writes them. */
  text: string;
  author: string;
  year?: number | undefined;
  pages?: number | undefined;
  subjects: readonly string[];
  formats: readonly string[];
  /** The colours a cover would be described by, the strongest first. */
  colours: readonly string[];
  /** Where a book falls when the whole shelf is laid out by colour. */
  colourOrder: number;
}

export interface ShelfAnswer {
  /** Books to show, the best first. */
  indexes: number[];
  /** What was found, in words. Empty when there is nothing to say. */
  found: string;
  /** What each book was chosen for, when its caption should say so. */
  fact: "year" | "pages" | null;
  /** The words that were looked for in titles and authors, rather than understood. */
  sought: string[];
}

type Kind = "subject" | "colour" | "format" | "when" | "length" | "order";
interface Facet {
  kind: Kind;
  label: string;
  test: (book: ShelfRecord) => boolean;
  /** Smaller comes first. Books it cannot place go last. */
  rank?: (book: ShelfRecord) => number | undefined;
}

const subject = (name: string): Facet => ({
  kind: "subject",
  label: name.toLowerCase(),
  test: (book) => book.subjects.includes(name),
});
const colour = (name: string): Facet => ({
  kind: "colour",
  label: name,
  test: (book) => book.colours.includes(name),
  // Covers mostly of the colour first, each run in its own small spectrum.
  rank: (book) => book.colours.indexOf(name) * 1000 + book.colourOrder,
});
const format = (name: string, label: string): Facet => ({
  kind: "format",
  label,
  test: (book) => book.formats.includes(name),
});
const order = (label: string, rank: (book: ShelfRecord) => number | undefined): Facet => ({
  kind: "order",
  label,
  test: () => true,
  rank,
});
const byYear = (book: ShelfRecord) => book.year;
const byPages = (book: ShelfRecord) => book.pages;
const backwards = (rank: (book: ShelfRecord) => number | undefined) => (book: ShelfRecord) => {
  const value = rank(book);
  return value === undefined ? undefined : -value;
};
const years = (label: string, from: number, to: number): Facet => ({
  kind: "when",
  label,
  test: ({ year }) => year !== undefined && year >= from && year <= to,
  rank: byYear,
});
const decade = (start: number) => years(`from the ${start}s`, start, start + 9);
const length = (label: string, from: number, to: number): Facet => ({
  kind: "length",
  label,
  test: ({ pages }) => pages !== undefined && pages >= from && pages <= to,
  rank: from > 0 ? backwards(byPages) : byPages,
});

const fiction = ["General fiction", "Fantasy", "Science fiction", "Mystery"];
let phrasebook: Map<string, Facet> | undefined;
/** Every phrase the shelf understands, in the words somebody would type. Written out at the first request. */
function readPhrasebook(): Map<string, Facet> {
  const phrases = new Map<string, Facet>();
  const teach = (facet: Facet, ...names: string[]) => {
    for (const name of names) phrases.set(name, facet);
  };
  teach(subject("History"), "history", "historical");
  teach(subject("Psychology"), "psychology");
  teach(subject("Philosophy"), "philosophy");
  teach(subject("Fantasy"), "fantasy");
  teach(subject("Technology"), "technology", "tech", "computing", "programming");
  teach(subject("Science"), "science");
  teach(subject("Business"), "business");
  teach(subject("Economics"), "economics");
  teach(subject("Politics"), "politics");
  teach(subject("Science fiction"), "science fiction", "sci fi", "scifi");
  teach(subject("Biography"), "biography", "biographies", "memoir", "memoirs");
  teach(subject("Health"), "health", "fitness");
  teach(subject("Finance"), "finance", "investing");
  teach(subject("Mathematics"), "mathematics", "maths", "math");
  teach(subject("Food & cooking"), "food", "food cooking", "cooking", "cookbook", "cookbooks", "recipes");
  teach(subject("Nature"), "nature");
  teach(subject("Communication"), "communication");
  teach(subject("Art & design"), "art", "art design", "design");
  teach(subject("Travel"), "travel");
  teach(subject("Mystery"), "mystery", "mysteries");
  teach(subject("True crime"), "true crime");
  teach(
    {
      kind: "subject",
      label: "crime",
      test: (book) => book.subjects.includes("Mystery") || book.subjects.includes("True crime"),
    },
    "crime",
  );
  teach(subject("Personal growth"), "personal growth", "personal development", "self help");
  teach(subject("General fiction"), "general fiction", "literary fiction");
  teach(subject("Mythology"), "mythology", "myth", "myths");
  teach(subject("Religion"), "religion", "religious");
  teach(subject("Games"), "games", "gaming");
  teach(
    { kind: "subject", label: "fiction", test: (book) => fiction.some((name) => book.subjects.includes(name)) },
    "fiction",
    "novel",
    "novels",
  );
  for (const name of ["red", "orange", "yellow", "green", "blue", "purple", "pink", "brown", "black", "white"])
    teach(colour(name), name);
  teach(colour("grey"), "grey", "gray", "silver");
  teach(colour("yellow"), "gold");
  teach(colour("blue"), "navy");
  teach(colour("purple"), "violet");
  teach(colour("white"), "cream");
  teach(format("Audiobook", "audiobook"), "audiobook", "audiobooks", "audio book", "audio books", "audio");
  teach(format("Kindle", "Kindle book"), "kindle", "ebook", "ebooks");
  teach(format("Physical", "book on paper"), "physical", "paper", "paperback", "paperbacks");
  teach(length("under 200 pages", 0, 199), "short", "quick");
  teach(length("over 600 pages", 601, Infinity), "long", "huge");
  teach(order("oldest first", byYear), "oldest", "oldest first", "by year", "by date");
  teach(order("newest first", backwards(byYear)), "newest", "newest first", "latest");
  teach(order("shortest first", byPages), "shortest", "shortest first", "by length");
  teach(order("longest first", backwards(byPages)), "longest", "longest first");
  teach(
    order("by colour", (book) => book.colourOrder),
    "every colour",
    "every color",
    "by colour",
    "by color",
    "colours",
    "colors",
    "rainbow",
  );
  return phrases;
}

/** Words that join a request together without narrowing it. */
const joining = new Set(
  "a about all an and any anything are book books by cover covers find for from i in is me my of on or show some something that the thing to with written".split(
    " ",
  ),
);
/** Three letters are enough to see where a word is going, and few enough to answer early. */
const PREFIX = 3;

const words = (query: string) =>
  normalizeNeedle(query)
    .toLowerCase()
    .split(/[^a-z0-9']+/)
    .filter(Boolean);

interface Request {
  facets: Facet[];
  /** Words left over, to be looked for in titles and authors. */
  rest: string[];
  /** A range that is still being typed, such as "before 19". */
  unfinished: boolean;
}

function either(facets: Facet[]): Facet | null {
  const [first, ...others] = facets;
  if (!first || others.length === 0) return first ?? null;
  const alike = facets.filter((facet) => facet.kind === first.kind);
  if (first.kind === "order") return first;
  return {
    ...first,
    label: [...new Set(alike.map((facet) => facet.label))].join(" or "),
    test: (book) => alike.some((facet) => facet.test(book)),
  };
}

const ranges = ["before", "after", "since", "under", "less", "over", "more"];

/** Take the ranges out of a request first: their numbers mean nothing word by word. */
function readRanges(asked: string, books: readonly ShelfRecord[]) {
  let query = asked;
  const facets: Facet[] = [];
  let unfinished = false;
  const take = (pattern: RegExp, read: (match: string[]) => Facet | null) => {
    query = query.replace(pattern, (...match: string[]) => {
      const facet = read(match);
      if (!facet) return match[0] ?? "";
      facets.push(facet);
      return " ";
    });
  };
  take(/\b(before|after|since) (\d{4})\b/, ([, side, digits]) => {
    const year = Number(digits);
    if (side === "before") return years(`from before ${year}`, -Infinity, year - 1);
    return years(`from ${side === "after" ? "after" : "since"} ${year}`, side === "after" ? year + 1 : year, Infinity);
  });
  take(/\b(\d{1,2})(?:st|nd|rd|th) century\b/, ([, digits]) => {
    const end = Number(digits) * 100;
    return years(`from the ${end - 100}s`, end - 100, end - 1);
  });
  take(/\b(under|less than|over|more than) (\d{2,4})(?: p[a-z]*)?\b/, ([, side, digits]) => {
    const pages = Number(digits);
    if (pages < 50) return null;
    return side === "under" || side === "less than"
      ? length(`under ${pages} pages`, 0, pages - 1)
      : length(`over ${pages} pages`, pages + 1, Infinity);
  });
  query = query.replace(/\b(?:before|after|since|under|less than|over|more than)(?: \d{0,3})?$/, () => {
    unfinished = true;
    return " ";
  });
  // The first letters of one of those words, when no book has a word that begins the same way.
  query = query.replace(/\b[a-z]{3,}$/, (word) => {
    if (!ranges.some((range) => range.startsWith(word))) return word;
    if (books.some((book) => words(book.text).some((other) => other.startsWith(word)))) return word;
    unfinished = true;
    return " ";
  });
  take(/\b([12]\d{2}0)s\b/, ([, digits]) => decade(Number(digits)));
  take(/\b(\d0)s\b/, ([, digits]) => decade(Number(digits) + (Number(digits) <= 20 ? 2000 : 1900)));
  take(/\b[12]\d{2,3}\b/, ([digits = ""]) => {
    const start = Number(digits.padEnd(4, "0"));
    if (digits.length === 3) return decade(start);
    // A year with nothing from it still has neighbours.
    return books.some((book) => book.year === start)
      ? years(`from ${start}`, start, start)
      : decade(start - (start % 10));
  });
  return { facets, unfinished, tokens: query.split(" ").filter(Boolean) };
}

function readRequest(query: string, books: readonly ShelfRecord[]): Request {
  const { facets, unfinished, tokens } = readRanges(words(query).join(" "), books);
  phrasebook ??= readPhrasebook();
  const vocabulary = phrasebook;
  const rest: string[] = [];
  for (let at = 0; at < tokens.length;) {
    let used = 0;
    for (let size = Math.min(3, tokens.length - at); size > 0 && !used; size--) {
      const facet = vocabulary.get(tokens.slice(at, at + size).join(" "));
      if (!facet) continue;
      facets.push(facet);
      used = size;
    }
    const tail = tokens.slice(at).join(" ");
    // "Science f" is on its way to science fiction, whatever "science" means alone.
    if (tail.length >= PREFIX && at + used < tokens.length + (used ? 0 : 1)) {
      const facet = either([...vocabulary].flatMap(([phrase, value]) => (phrase.startsWith(tail) ? [value] : [])));
      if (facet) {
        if (used) facets.pop();
        facets.push(facet);
        used = tokens.length - at;
      }
    }
    if (!used) {
      const token = tokens[at];
      if (token) rest.push(token);
      used = 1;
    }
    at += used;
  }
  return { facets, rest: rest.filter((word) => !joining.has(word)), unfinished };
}

const count = (total: number, noun: string) => `${total} ${noun}${total === 1 ? "" : "s"}`;

function describeFacets(facets: Facet[], rest: string[], chosen: number, named: number, total: number): string {
  const labels = (kind: Kind) => facets.flatMap((facet) => (facet.kind === kind ? [facet.label] : []));
  const sorted = labels("order").at(-1);
  if (facets.every((facet) => facet.kind === "order") && !rest.length) return `All ${total} books, ${sorted}`;
  const [noun = "book"] = labels("format");
  const on = noun === "book on paper" ? " on paper" : "";
  return [
    count(chosen, [...labels("colour"), ...labels("subject"), on ? "book" : noun].join(" ")) + on,
    ...labels("length"),
    ...labels("when"),
    ...(rest.length ? [`matching “${rest.join(" ")}”`] : []),
  ]
    .join(" ")
    .concat(sorted ? `, ${sorted}` : "", named ? `, and ${named} by name` : "");
}

function describeNames(books: ShelfRecord[], query: string): string {
  const [first] = books;
  if (!first) return "";
  const asked = words(query);
  const author = words(first.author);
  const byAuthor =
    books.every((book) => book.author === first.author) &&
    asked.every((word) => author.some((name) => name.startsWith(word)));
  if (byAuthor) return `${count(books.length, "book")} by ${first.author}`;
  return books.length === 1 ? "Just the one" : `${books.length} books for “${query.trim()}”`;
}

/**
 * Answer a request the way somebody who knows the shelf would. Titles and authors are
 * always looked at first; then colours, subjects, dates, lengths and formats narrow
 * each other, with any other words still looked for by name.
 */
export function askBookshelf(books: readonly ShelfRecord[], query: string): ShelfAnswer {
  const everything = books.map((_, index) => index);
  const asked = words(query);
  if (!normalizeNeedle(query)) return { indexes: everything, found: "", fact: null, sought: [] };
  const haystack = books.map((book) => book.text);
  let named = findBookshelfMatchIndexes(haystack, query);
  const { facets, rest, unfinished } = readRequest(query, books);
  const pick = (indexes: number[]) => indexes.flatMap((index) => books[index] ?? []);

  if (!facets.length) {
    if (!named.length && unfinished) return { indexes: everything, found: "", fact: null, sought: [] };
    if (!named.length && rest.length) named = findBookshelfMatchIndexes(haystack, rest.join(" "));
    return { indexes: named, found: describeNames(pick(named), query), fact: null, sought: asked };
  }

  // Beside an understood request, only whole beginnings of words count as a name.
  named = named.filter((index) => {
    const text = words(books[index]?.text ?? "");
    return asked.every((word) => text.some((other) => other.startsWith(word)));
  });
  const among = rest.length ? findBookshelfMatchIndexes(haystack, rest.join(" ")) : everything;
  const chosen = among.filter((index) => {
    const book = books[index];
    return book && facets.every((facet) => facet.test(book));
  });
  const ranked = facets.findLast((facet) => facet.kind === "order") ?? facets.findLast((facet) => facet.rank);
  if (ranked?.rank) {
    const { rank } = ranked;
    const place = (index: number) => {
      const book = books[index];
      return (book && rank(book)) ?? Infinity;
    };
    const places = new Map(chosen.map((index) => [index, place(index)]));
    chosen.sort((left, right) => {
      const [a = 0, b = 0] = [places.get(left), places.get(right)];
      return a === b ? 0 : a - b;
    });
  }
  const listed = new Set(chosen);
  const extra = facets.some((facet) => facet.kind === "order") ? [] : named.filter((index) => !listed.has(index));
  // A book asked for by name leads, unless the rest are in an order it would break.
  const ordered = ranked?.kind !== "colour" && ranked ? [...chosen, ...extra] : [...new Set([...named, ...chosen])];
  const dated = facets.some(({ kind, label }) => kind === "when" || (kind === "order" && /oldest|newest/.test(label)));
  const measured = facets.some(
    ({ kind, label }) => kind === "length" || (kind === "order" && /shortest|longest/.test(label)),
  );
  return {
    indexes: ordered,
    found: chosen.length
      ? describeFacets(facets, rest, chosen.length, extra.length, books.length)
      : describeNames(pick(ordered), query),
    fact: dated ? "year" : measured ? "pages" : null,
    sought: rest,
  };
}
