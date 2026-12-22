import manifest from "./data/bookshelf-atlas.json" with { type: "json" };

export const atlasSheets: {
  covers: string;
  previews: string;
  count: number;
} = manifest.sheets;
