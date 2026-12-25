import { describe, expect, test } from "bun:test";

import { askBookshelf, type ShelfRecord } from "./bookshelf-ask";

function record(title: string, author: string, about: Partial<ShelfRecord> = {}): ShelfRecord {
  return {
    text: `${title} ${author}`,
    author,
    subjects: [],
    formats: ["Physical"],
    colours: ["white"],
    colourOrder: 0,
    ...about,
  };
}
const shelf = [
  record("Dune", "Frank Herbert", { year: 1965, pages: 700, subjects: ["Science fiction"], colours: ["black"] }),
  record("Red Notice", "Bill Browder", { year: 2015, subjects: ["Politics"], colours: ["grey"], colourOrder: 5 }),
  record("Apple in China", "Patrick McGee", { year: 2025, subjects: ["Business"], colours: ["red"], colourOrder: 1 }),
  record("The Hobbit", "J.R.R. Tolkien", {
    year: 1937,
    pages: 310,
    subjects: ["Fantasy"],
    formats: ["Physical", "Audiobook"],
    colours: ["green", "red"],
    colourOrder: 3,
  }),
  record("The Two Towers", "J.R.R. Tolkien", { year: 1954, subjects: ["Fantasy"], colours: ["blue"], colourOrder: 4 }),
  record("The Book of Tea", "Okakura Kakuzo", { year: 1906, pages: 90, subjects: ["History"], colours: ["green"] }),
  record("A Short History of Nearly Everything", "Bill Bryson", { year: 2003, subjects: ["History", "Science"] }),
];
const ask = (query: string) => {
  const { indexes, ...answer } = askBookshelf(shelf, query);
  return { ...answer, titles: indexes.map((index) => shelf[index]?.text.split(" ").slice(0, 3).join(" ")) };
};

describe("asking the bookshelf", () => {
  test("still finds titles and authors, and says whose they are", () => {
    expect(ask("tolkien").titles).toHaveLength(2);
    expect(ask("tolkien").found).toBe("2 books by J.R.R. Tolkien");
    expect(ask("dune")).toMatchObject({ found: "Just the one", sought: ["dune"], fact: null });
    expect(ask("nothing like it").titles).toEqual([]);
    expect(ask("  ")).toMatchObject({ found: "", titles: { length: shelf.length } });
  });
  test("puts a book of that name ahead of covers of that colour", () => {
    expect(ask("red").titles).toEqual(["Red Notice Bill", "Apple in China", "The Hobbit J.R.R."]);
    expect(ask("red").found).toBe("2 red books, and 1 by name");
  });
  test("lets each part of a request narrow the others", () => {
    expect(ask("blue fantasy books")).toMatchObject({ found: "1 blue fantasy book", titles: ["The Two Towers"] });
    expect(ask("green tolkien").found).toBe("1 green book matching “tolkien”");
    expect(ask("fantasy audiobooks").titles).toEqual(["The Hobbit J.R.R."]);
    expect(ask("purple audiobooks").titles).toEqual([]);
  });
  test("reads dates and lengths, in order, and gives them as the reason", () => {
    expect(ask("the 1960s")).toMatchObject({ found: "1 book from the 1960s", fact: "year" });
    expect(ask("before 1960").titles).toEqual(["The Book of", "The Hobbit J.R.R.", "The Two Towers"]);
    expect(ask("20th century").titles).toHaveLength(4);
    expect(ask("under 200 pages")).toMatchObject({ titles: ["The Book of"], fact: "pages" });
    expect(ask("over 300 pages").titles).toEqual(["Dune Frank Herbert", "The Hobbit J.R.R."]);
  });
  test("orders the whole shelf when asked to", () => {
    expect(ask("oldest").titles[0]).toBe("The Book of");
    expect(ask("newest").titles[0]).toBe("Apple in China");
    expect(ask("every colour")).toMatchObject({ found: "All 7 books, by colour", titles: { length: 7 } });
  });
  test("never comes up empty on the way to a phrase it understands", () => {
    for (const phrase of [
      "blue",
      "1960s",
      "science fiction",
      "audiobooks",
      "under 200 pages",
      "before 1960",
      "history",
    ])
      for (let typed = 3; typed <= phrase.length; typed++)
        expect({ typed: phrase.slice(0, typed), any: ask(phrase.slice(0, typed)).titles.length > 0 }).toEqual({
          typed: phrase.slice(0, typed),
          any: true,
        });
  });
});
