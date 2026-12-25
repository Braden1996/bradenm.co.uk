import manifest from "./data/bookshelf-atlas.json" with { type: "json" };

export const atlasSheets: {
  covers: string;
  previews: string;
  count: number;
} = manifest.sheets;

/** Each book as it stands on a phone's shelf. */
export const atlasStanding: ReadonlyMap<string, string> = new Map(
  manifest.books.map(({ id, standing }) => [id, standing]),
);
