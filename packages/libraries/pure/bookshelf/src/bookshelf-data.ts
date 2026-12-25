import { atlasProfile, type AtlasBook } from "./atlas-layout";

interface BookshelfSearchRecord {
  id: string;
  text: string;
  details?:
    | {
        firstPublished?: string | undefined;
        pages?: string | undefined;
        categories?: string[] | undefined;
      }
    | undefined;
}

export interface BookshelfPayload {
  books: BookshelfSearchRecord[];
  atlas: AtlasBook[];
}

interface BookshelfSourceRow {
  author: string;
  medium: string;
  title: string;
}

type BookshelfCoverMap = Record<
  string,
  {
    candidates?: { src: string; width: number; height: number }[];
    height?: number;
    src?: string;
    width?: number;
  }
>;

type GroupedBook = Pick<AtlasBook, "id" | "title" | "author" | "cover"> & {
  mediumSet: Set<string>;
};

const mediumOrder = ["Physical", "Audiobook", "Kindle"] as const;
const mediumOrderSet = new Set<string>(mediumOrder);
let sortCollator: Intl.Collator | undefined;

export function normalizeNeedle(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeText(value: string) {
  return normalizeNeedle(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function stripLeadingArticle(value: string) {
  const trimmed = value.trim();
  const withoutLeadingMarks = trimmed.replace(/^[^A-Za-z0-9]+/, "");
  const withoutArticle = withoutLeadingMarks.replace(/^(?:the|an|a)\s+/i, "");

  return withoutArticle || withoutLeadingMarks || trimmed;
}

export function buildHaystackValue(book: Pick<AtlasBook, "author" | "title">): string {
  return `${normalizeNeedle(book.title)} ${normalizeNeedle(book.author)}`.trim();
}

export function formatBookshelfResultsCount(visible: number, total: number, filtered = false): string {
  const noun = total === 1 ? "title" : "titles";

  return filtered ? `${visible} of ${total} ${noun}` : `${total} ${noun}`;
}

function compareBooks(left: Pick<AtlasBook, "title" | "author">, right: Pick<AtlasBook, "title" | "author">) {
  sortCollator ??= new Intl.Collator("en-GB", {
    ignorePunctuation: true,
    numeric: true,
    sensitivity: "base",
  });
  return (
    sortCollator.compare(stripLeadingArticle(left.title), stripLeadingArticle(right.title)) ||
    sortCollator.compare(left.author.trim(), right.author.trim())
  );
}

export interface BookshelfViewModel {
  books: AtlasBook[];
  payload: BookshelfPayload;
}

export function buildBookshelfViewModel(
  sourceRows: BookshelfSourceRow[],
  coverMap: BookshelfCoverMap,
  pagesOf: (title: string, author: string) => string | undefined = () => undefined,
): BookshelfViewModel {
  const groupedBooks = new Map<string, GroupedBook>();

  sourceRows.forEach((row) => {
    const author = row.author || "Unknown author";
    const key = `${normalizeText(row.title)}::${normalizeText(author)}`;
    const existing = groupedBooks.get(key);

    if (existing) {
      existing.mediumSet.add(row.medium);
      return;
    }

    groupedBooks.set(key, {
      id: `book-${groupedBooks.size + 1}`,
      title: row.title,
      author,
      mediumSet: new Set([row.medium]),
      cover: {
        src: coverMap[key]?.src ?? "",
        width: coverMap[key]?.width ?? 0,
        height: coverMap[key]?.height ?? 0,
        // Keep manifest-only fields (such as filenames) out of the browser data.
        candidates: (coverMap[key]?.candidates ?? []).map(({ src, width, height }) => ({
          src,
          width,
          height,
        })),
      },
    });
  });

  // Stable sorting keeps source order when both title and author collate equally.
  const books = [...groupedBooks.values()].toSorted(compareBooks).map(({ mediumSet, ...book }, atlasIndex) =>
    Object.assign(book, {
      atlasIndex,
      formats: [
        ...mediumOrder.filter((medium) => mediumSet.has(medium)),
        ...[...mediumSet]
          .filter((medium) => !mediumOrderSet.has(medium))
          .toSorted((left, right) => left.localeCompare(right)),
      ],
      profile: atlasProfile(
        book.title,
        book.author,
        book.cover.width,
        book.cover.height,
        pagesOf(book.title, book.author),
      ),
    }),
  );

  return {
    books,
    payload: {
      atlas: books,
      books: books.map((book) => ({
        id: book.id,
        text: buildHaystackValue(book),
      })),
    },
  };
}
