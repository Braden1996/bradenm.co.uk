import type { AtlasBook } from "@bradenm/bookshelf/atlas-layout";

declare global {
  interface Window {
    renderAtlasPreview: (book: AtlasBook) => Promise<string>;
    renderShelfPrint: (book: AtlasBook) => Promise<string>;
  }
}
