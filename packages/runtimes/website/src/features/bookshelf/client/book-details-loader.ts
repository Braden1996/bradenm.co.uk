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
