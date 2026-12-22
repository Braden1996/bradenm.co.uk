<!-- cspell:words fonttools hmtx Brotli subsetting -->

# Font generation

`bun run build:fonts` generates the committed web fonts using the pinned Python,
fonttools and Brotli versions in `Dockerfile`. `bun run build:docker` runs the same
font stage before building the site. Ordinary Astro builds use the committed
fonts and do not require Python or Docker.

The existing subsets retain Latin characters, punctuation, kerning and ligatures.
Source Sans also retains its full weight axis, real small capitals and capital
punctuation. Newsreader is instanced at weight 400 and optical size 18 before
subsetting. Its missing-glyph outline and license URL are explicitly retained,
and the instance keeps the source timestamp so rebuilds produce the same bytes.
Caveat already has its final static weight and Latin glyph set; its contextual
alternates and hints remain intact.

After subsetting, `optimize.py` enables the optional
[WOFF2 horizontal-metrics transform](https://www.w3.org/TR/WOFF2/#hmtx_table_format).
It compresses repeated bearing information without changing the decoded font.
The script compares every decoded table before accepting an output, ignoring only
the container checksum, and writes it only when it is smaller. Repeated runs are
idempotent. It does not remove glyphs, outlines, hints, names or layout features.

The 9 September 2026 transformation reduced the shipped fonts as follows:

| Font               | Before    | After     | Saved   |
| ------------------ | --------- | --------- | ------- |
| Source Sans        | 25,492 B  | 25,492 B  | 0 B     |
| Recoleta           | 17,740 B  | 17,648 B  | 92 B    |
| Newsreader regular | 18,060 B  | 17,808 B  | 252 B   |
| Newsreader italic  | 19,224 B  | 18,900 B  | 324 B   |
| Caveat             | 50,904 B  | 50,500 B  | 404 B   |
| Total              | 131,420 B | 130,348 B | 1,072 B |

Every decoded table remains byte-identical to the previous committed fonts,
except the container checksums and Newsreader's now reproducible modification
timestamps. The generation commands were replayed locally with the pinned
fonttools and Brotli versions and reproduced all five files byte-for-byte.

These are small additional savings because the original pipeline already does
most useful subsetting. Keeping Source Sans subroutines increased its size to
28,476 B; rebuilding them increased it to 26,352 B; restricting its weight axis
to 400–700 increased it to 25,900 B. Those alternatives were not adopted. Removing
kerning or small capitals, changing outlines, or limiting the fonts to today's
visible text would change rendering or reduce support for book titles and future
content.
