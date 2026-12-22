import type { Locator, Page } from "@playwright/test";

import { buildBookshelfViewModel } from "@bradenm/bookshelf/bookshelf-data";
import { findBookshelfMatchIndexes } from "@bradenm/bookshelf/bookshelf-search";
import bookshelfCoverManifest from "@bradenm/bookshelf/data/bookshelf-covers.json" with { type: "json" };
import bookshelfData from "@bradenm/bookshelf/data/bookshelf.json" with { type: "json" };

// The shelf grows whenever a book is added. Tests read its size, its search
// results and its books by title from the catalogue itself rather than from
// counts or positions that every addition would move.
const shelf = buildBookshelfViewModel(bookshelfData, bookshelfCoverManifest.covers);

/** The number of distinct books the shelf prints. */
export const BOOK_COUNT: number = shelf.books.length;

/** How many books the shelf's own search finds for a query. */
export function searchMatchCount(query: string): number {
  return findBookshelfMatchIndexes(
    shelf.payload.books.map((book) => book.text),
    query,
  ).length;
}

/** A book's button by its title, wherever that title now sorts. */
export function bookButton(page: Page, title: string): Locator {
  return page.locator(`[data-book-open][aria-label^="${title} — "]`);
}
