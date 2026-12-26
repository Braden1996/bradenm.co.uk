import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { compress, decompress } from "wawoff2";

import { paths } from "../command-line/paths";
import { subsetFont, type FontCut } from "./subset-font";

function range(first: number, last = first) {
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

// Basic Latin, Latin-1, curly quotes and the ellipsis.
const LATIN = [...range(0x20, 0x7f), ...range(0xa0, 0xff), ...range(0x2018, 0x201d), 0x2026];
const TEXT_FEATURES = ["kern", "liga", "calt"];

// Newsreader sets the about letter and nothing else, always at one weight, so
// the variable face is fixed to a static 400 at the text optical size; the
// whole axis would be ~110KB of dead bytes. En and em dashes are kept here
// (the letter is prose); the UI faces still omit them.
const NEWSREADER = {
  unicodes: [...LATIN, ...range(0x2013, 0x2014)],
  features: TEXT_FEATURES,
  names: [14],
  axes: { wght: 400, opsz: 18 },
};

const FONTS: readonly { source: string; output: string; cut: FontCut }[] = [
  {
    // One variable face covers every body weight the site uses (400 through
    // 700). The whole 200-900 axis is kept: narrowing it makes the file larger.
    // `smcp` buys real small caps for the eyebrow labels, drawn at small-cap
    // stem weight rather than shrunken capitals. `case` lifts hyphens, parens
    // and the middot onto the cap axis, which every uppercase label needs.
    source: "source-sans-3-variable.woff2",
    output: "source-sans-3-variable.subset.woff2",
    cut: { unicodes: LATIN, features: [...TEXT_FEATURES, "case", "smcp"] },
  },
  {
    source: "recoleta-semibold.woff2",
    output: "recoleta-semibold.subset.woff2",
    cut: { unicodes: LATIN, features: TEXT_FEATURES },
  },
  { source: "newsreader-variable.woff2", output: "newsreader-regular.subset.woff2", cut: NEWSREADER },
  { source: "newsreader-italic-variable.woff2", output: "newsreader-italic.subset.woff2", cut: NEWSREADER },
];

export async function cutFonts(): Promise<void> {
  for (const { source, output, cut } of FONTS) {
    const font = await decompress(await readFile(path.join(paths.fonts, source)));
    const subset = await compress(await subsetFont(font, cut));
    await writeFile(path.join(paths.public, "fonts", output), subset);
    console.log(`${output}: ${subset.length} bytes`);
  }
}
