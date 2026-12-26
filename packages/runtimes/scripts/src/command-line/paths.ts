import path from "node:path";

import { readEnvironment } from "./environment";

const root = path.resolve(import.meta.dirname, "../../../../..");

function from(...parts: string[]) {
  return path.join(root, ...parts);
}

export const paths = {
  root,
  website: from("packages/runtimes/website"),
  browserTests: from("packages/runtimes/website-e2e"),
  public: from("packages/runtimes/website/public"),
  signature: from("packages/runtimes/website/public/about/signature"),
  siteData: from("packages/runtimes/website/src/data"),
  siteImages: from("packages/runtimes/website/src/images"),
  catalogue: from("packages/libraries/pure/bookshelf/src/data"),
  bookshelf: from("packages/libraries/pure/bookshelf/src"),
  atlas: from("packages/libraries/dom/book-atlas/src"),
  portraitCanvas: from("packages/libraries/dom/portrait-canvas/src"),
  signatureRig: from("packages/libraries/pure/signature/src"),
  portrait: from("packages/runtimes/website/src/images/about-portrait"),
  images: from("images/source"),
  fonts: from("fonts/source"),
  scripts: from("packages/runtimes/scripts"),
} as const;

/** The built site: the directory a flag names, then `SITE_OUTPUT`, then what `sgt build website` wrote. */
export function siteOutput(named?: string): string {
  return path.resolve(named ?? readEnvironment().SITE_OUTPUT ?? from(".sergeant/out/bradenm/website"));
}

/** Where a script leaves its evidence unless told otherwise. */
export function artifacts(named: string | undefined, name: string): string {
  return named ? path.resolve(named) : path.join(paths.browserTests, "artifacts", name);
}
