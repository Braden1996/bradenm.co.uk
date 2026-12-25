import { expect, test } from "bun:test";

import { askBookshelf } from "./bookshelf-ask";
import { loadBookshelfSource } from "./bookshelf-source";
import reviewed from "./data/bookshelf-categories.json" with { type: "json" };

const { books, payload } = loadBookshelfSource();
const shelf = books.map((book, index) => ({
  text: payload.books[index]?.text ?? "",
  author: book.author,
  subjects: payload.books[index]?.details?.categories ?? [],
  formats: book.formats,
  colours: [],
  colourOrder: 0,
}));

test("every book carries its reviewed categories", () => {
  const byBook = new Map(reviewed.map((entry) => [`${entry.title}::${entry.author}`, entry.categories]));
  expect(byBook.size).toBe(books.length);
  books.forEach((book, index) => {
    const categories = byBook.get(`${book.title}::${book.author}`) ?? [];
    expect({ title: book.title, count: categories.length > 0 && categories.length <= 3 }).toEqual({
      title: book.title,
      count: true,
    });
    expect(shelf[index]?.subjects).toEqual(categories);
  });
});

test("search finds every category by its own name", () => {
  for (const name of new Set(reviewed.flatMap((entry) => entry.categories))) {
    const expected = shelf.filter((book) => book.subjects.includes(name)).length;
    const { found } = askBookshelf(shelf, name);
    expect(found).toStartWith(`${expected} ${name.toLowerCase()} book`);
  }
});

test("fiction gathers every kind of novel, and leaves the rest of the shelf alone", () => {
  const { indexes } = askBookshelf(shelf, "fiction");
  const titles = indexes.map((index) => books[index]?.title);
  for (const title of ["Stoner", "Dune", "The Hobbit", "Dissolution"]) expect(titles).toContain(title);
  expect(titles).not.toContain("An Introduction to Database Systems");
});
